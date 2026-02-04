import Chat from "../models/Chat.js";


// API Controller for getting all chats
export const createChat = async (req, res) => {
  try {
    const userId = req.user._id

    const chatData = {
      userId,
      messages: [],
      name: "New Chat",
      userName: req.user.name
    }

    await Chat.create(chatData)
    res.json({ success: true, message: "Chat created" })
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
}

// API Controller for getting all chats
export const getChats = async (req, res) => {
  try {
    const userId = req.user._id
    const chats = await Chat.find({ userId }).sort({ updatedAt: -1 })

    res.json({ success: true, chats })
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
}

// API Controller for deleting a chat
export const deleteChat = async (req, res) => {
  try {
    const userId = req.user._id;
    const { chatId } = req.params; // ✅ FIXED

    const result = await Chat.deleteOne({ _id: chatId, userId });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Chat not found",
      });
    }

    res.json({ success: true, message: "Chat Deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
