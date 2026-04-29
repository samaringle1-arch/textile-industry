const db = require('../config/mysql');

let model = null;
try {
  const { GoogleGenerativeAI } = require("@google/generative-ai");
  if (process.env.GEMINI_API_KEY) {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
  }
} catch (err) {
  console.warn('Gemini AI not available:', err.message);
}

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
      GROUP BY status
    `);

    let context = "BUSINESS CONTEXT:\n";
    context += `Revenue this month: ₹${(revenue[0]?.total || 0).toLocaleString('en-IN')}\n`;
    context += `Top Products: ${topProducts.map(p => `${p.product_name} (${p.qty})`).join(', ') || 'No data yet'}\n`;
    context += `Inventory Alerts: ${alerts.map(a => `${a.product_name} (Stock: ${a.quantity}, Min: ${a.reorder_level})`).join(', ') || 'None'}\n`;
    context += `Order Status: ${statuses.map(s => `${s.status}: ${s.count}`).join(', ')}\n`;

    return context;
  } catch (err) {
    console.error('Context build failed:', err);
    return "Error building business context.";
  }
}

/**
 * Ask Gemini about business data using RAG.
 * Falls back to a context-based summary if Gemini is unavailable.
 */
async function askRAG(userQuestion, history = []) {
  const context = await buildContext();

  // If Gemini API is not configured, return context summary as fallback
  if (!model) {
    return { 
      answer: `AI is running in offline mode (no Gemini API key configured). Here is your current business data:\n\n${context}\n\nTo enable AI-powered answers, add a valid GEMINI_API_KEY to your .env file.`
    };
  }

  try {
    const systemPrompt = `You are a business intelligence assistant for TextileOS, a textile factory management system. Use the following live database context to answer the owner's question accurately. Context:\n${context}\nBe concise, use Indian Rupee (₹) for currency, and speak as a helpful business advisor.`;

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
  } catch (err) {
    console.error('Gemini RAG error:', err.message);
    return { 
      answer: `I couldn't process your question right now. Here is the latest business summary:\n\n${context}`
    };
  }
}

module.exports = { buildContext, askRAG };
