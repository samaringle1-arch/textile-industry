const db = require('../config/mysql');
const { GoogleGenerativeAI } = require("@google/generative-ai");

// Initialize Gemini AI
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

/**
 * Builds a text summary of live business data for AI context
 */
async function buildContext() {
  try {
    const [revenue] = await db.execute(`
      SELECT SUM(oi.quantity * oi.unit_price) as total 
      FROM orders o JOIN order_items oi ON o.order_id = oi.order_id
      WHERE o.status != 'cancelled' AND o.created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')
    `);
    
    const [topProducts] = await db.execute(`
      SELECT p.product_name, SUM(oi.quantity) as qty
      FROM order_items oi JOIN products p ON oi.product_id = p.product_id
      JOIN orders o ON oi.order_id = o.order_id
      WHERE o.created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')
      GROUP BY p.product_id, p.product_name ORDER BY qty DESC LIMIT 5
    `);

    const [alerts] = await db.execute(`
      SELECT p.product_name, i.quantity, i.reorder_level
      FROM inventory i JOIN products p ON i.product_id = p.product_id
      WHERE i.quantity <= i.reorder_level
    `);

    const [statuses] = await db.execute(`
      SELECT status, COUNT(*) as count 
      FROM orders 
      WHERE created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')
      GROUP BY status
    `);

    let context = "BUSINESS CONTEXT:\n";
    context += `Revenue this month: ₹${(revenue[0]?.total || 0).toLocaleString('en-IN')}\n`;
    context += `Top 5 Products this month: ${topProducts.map(p => `${p.product_name} (${p.qty})`).join(', ')}\n`;
    context += `Inventory Alerts (Low Stock): ${alerts.map(a => `${a.product_name} (Stock: ${a.quantity}, Reorder: ${a.reorder_level})`).join(', ') || 'None'}\n`;
    context += `Order Statuses this month (count): ${statuses.map(s => `${s.status}: ${s.count}`).join(', ')}\n`;

    return context;
  } catch (err) {
    console.error('Context build failed:', err);
    return "Error building business context.";
  }
}

/**
 * Ask Gemini about business data using RAG
 */
async function askRAG(userQuestion, history = []) {
  const context = await buildContext();
  
  const systemPrompt = `You are a business intelligence assistant for TextileOS. Use the following live database context to answer the owner's question accurately. Context:\n${context}\nBe concise and use Indian Rupee (₹) for currency.`;

  // Filter history to Gemini format { role: 'user' | 'model', parts: [{ text: string }] }
  const chatHistory = history.map(h => ({
    role: h.role === 'user' ? 'user' : 'model',
    parts: [{ text: h.content }]
  }));

  const chat = model.startChat({
    history: chatHistory,
    systemInstruction: {
      parts: [{ text: systemPrompt }]
    }
  });

  const result = await chat.sendMessage(userQuestion);
  const response = await result.response;
  
  return { answer: response.text() };
}

module.exports = { buildContext, askRAG };
