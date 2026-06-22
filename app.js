const express = require('express');
const bcryptjs = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');

// Connect DB
require('./db/connection');

// Import database schemas
const Users = require('./models/Users');
const Conversation = require('./models/Conversation');
const Messages = require('./models/Messages');

// Express App Initialization
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cors());

const port = process.env.PORT || 8000;

const server = require('http').createServer(app);
const io = require('socket.io')(server, {
    cors: {
        origin: '*', 
    }
});

let socketUsers = [];

io.on('connection', socket => {
    console.log('User connected via socket interface ID:', socket.id);
    
    socket.on('addUser', userId => {
        if (!userId) return;
        const isUserExist = socketUsers.find(user => user.userId === userId);
        if (!isUserExist) {
            socketUsers.push({ userId, socketId: socket.id });
        } else {
            isUserExist.socketId = socket.id; 
        }
        io.emit('getUsers', socketUsers);
    });

    socket.on('sendMessage', async ({ senderId, receiverId, message }) => {
        const receiver = socketUsers.find(user => user.userId === receiverId);
        const sender = socketUsers.find(user => user.userId === senderId);
        
        try {
            const user = await Users.findById(senderId);
            const messagePayload = {
                senderId,
                receiverId,
                message,
                user: { id: user?._id, fullName: user?.fullName, email: user?.email }
            };

            if (receiver) {
                io.to(receiver.socketId).emit('getMessage', messagePayload);
            }
            if (sender) {
                io.to(sender.socketId).emit('getMessage', messagePayload);
            }
        } catch (err) {
            console.error("Socket message processing loop crash:", err);
        }
    });

    socket.on('disconnect', () => {
        socketUsers = socketUsers.filter(user => user.socketId !== socket.id);
        io.emit('getUsers', socketUsers);
        console.log('User disconnected from socket reference:', socket.id);
    });
});

// Routes
app.get('/', (req, res) => {
    res.send('Welcome');
});

// REGISTRATION ROUTE
app.post('/api/register', async (req, res) => {
    try {
        const { fullName, email, password } = req.body;
        if (!fullName || !email || !password) return res.status(400).send('Please fill all required fields');

        const isAlreadyExist = await Users.findOne({ email });
        if (isAlreadyExist) return res.status(400).send('User already exist');

        bcryptjs.hash(password, 10, async (err, hashedPassword) => {
            if (err) return res.status(500).send('Error hashing password');
            const newUser = new Users({ fullName, email, password: hashedPassword });
            await newUser.save();
            return res.status(200).send('User registered successfully');
        });
    } catch (error) {
        res.status(500).send('Server Error');
    }
});

// LOGIN ROUTE
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).send('Please fill all required fields');

        const user = await Users.findOne({ email });
        if (!user) return res.status(400).send('User email or password is incorrect');

        const validateUser = await bcryptjs.compare(password, user.password);
        if (!validateUser) return res.status(400).send('User email or password is incorrect');

        const payload = { userId: user._id, email: user.email };
        const JWT_SECRET_KEY = process.env.JWT_SECRET_KEY || 'THIS_IS_A_JWT_SECRET_KEY';

        jwt.sign(payload, JWT_SECRET_KEY, { expiresIn: 84600 }, async (err, token) => {
            if (err) return res.status(500).send('Error generating token');
            await Users.updateOne({ _id: user._id }, { $set: { token } });
            return res.status(200).json({ 
                user: { id: user._id, email: user.email, fullName: user.fullName }, 
                token 
            });
        });
    } catch (error) {
        res.status(500).send('Server Error');
    }
});

// CONVERSATION CREATION ROUTE
app.post('/api/conversation', async (req, res) => {
    try {
        const { senderId, receiverId } = req.body;
        const newConversation = new Conversation({ members: [senderId, receiverId] });
        await newConversation.save();
        res.status(200).send('Conversation created successfully');
    } catch (error) { 
        res.status(500).send('Server Error');
    }
});

// GET ALL CONVERSATIONS FOR SIDEBAR
app.get('/api/conversations/:userId', async (req, res) => {
    try {
        const userId = req.params.userId;
        const conversations = await Conversation.find({ members: { $in: [userId] } });
        const conversationUserData = await Promise.all(conversations.map(async (conversation) => {
            const receiverId = conversation.members.find((member) => member.toString() !== userId.toString());
            const user = await Users.findById(receiverId);
            return { user: { id: user?._id, _id: user?._id, email: user?.email, fullName: user?.fullName }, conversationId: conversation._id };
        }));
        res.status(200).json(conversationUserData);
    } catch (error) {
        res.status(500).send('Server Error');
    }
});

// POST MESSAGE ROUTE
app.post('/api/message', async (req, res) => {
    try {
        const { senderId, message, receiverId } = req.body;
        if (!senderId || !receiverId || !message) return res.status(400).send('Please fill all required fields');

        let conversation = await Conversation.findOne({ members: { $all: [senderId, receiverId] } });
        if (!conversation) {
            conversation = new Conversation({ members: [senderId, receiverId] });
            await conversation.save();
        }

        const newMessage = new Messages({ conversationId: conversation._id, senderId, message });
        await newMessage.save();
        return res.status(200).json({ message: 'Message sent successfully' });
    } catch (error) {
        res.status(500).send('Server Error');
    }
});

// GET MESSAGES ROUTE
app.get('/api/message', async (req, res) => {
    try {
        const { senderId, receiverId } = req.query;
        if (!senderId || !receiverId) return res.status(200).json([]);

        const conversation = await Conversation.findOne({ members: { $all: [senderId, receiverId] } });
        if (!conversation) return res.status(200).json([]);

        const messages = await Messages.find({ conversationId: conversation._id });
        const messageUserData = await Promise.all(messages.map(async (message) => {
            const user = await Users.findById(message.senderId);
            return { user: { id: user?._id, email: user?.email, fullName: user?.fullName }, message: message.message };
        }));
        res.status(200).json(messageUserData);
    } catch (error) {
        res.status(500).send('Server Error');
    }
});

// GET ALL USERS LIST
app.get('/api/users', async (req, res) => {
    try {
        const users = await Users.find();
        const usersData = await Promise.all(users.map(async (user) => {
            return { user: { email: user.email, fullName: user.fullName }, userId: user._id };
        }));
        res.status(200).json(usersData);
    } catch (error) {
        res.status(500).send('Server Error');
    }
});

server.listen(port, () => {
    console.log(`listening on port ` + port);
});