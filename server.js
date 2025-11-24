const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs/promises');
const bcrypt = require('bcrypt');
const nodemailer = require('nodemailer');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { 
    cors: { origin: '*' },
    maxHttpBufferSize: 10e6 
});

// --- CONFIGURATION ---
const SECRET_KEY = '8b41580ce722493dc6f2bda7b26b8449c37d22978f022ecc32abf217265cb32e'; // CHANGE THIS!
const USERS_FILE = path.join(__dirname, 'users.json');
const SALT_ROUNDS = 10;

// !!! IMPORTANT: REPLACE THESE PLACEHOLDERS with your Mailtrap credentials
const EMAIL_CONFIG = {
    host: 'sandbox.smtp.mailtrap.io',
    port: 587,
    secure: false,   // Mailtrap всегда secure=false
    auth: {
        user: '37ec8036af8487',
        pass: 'e4b329aeb2c8f5'
    }
};


if (EMAIL_CONFIG.auth.user.includes('YOUR_MAILTRAP_')) {
    console.warn("WARNING: Mailtrap credentials in EMAIL_CONFIG are placeholders. Registration emails will fail until updated.");
}

// *** UPDATED TO USE YOUR NGROK URL ***
const SERVER_URL = 'https://eusebia-nostologic-luxuriantly.ngrok-free.dev'; 

const SENDER_EMAIL = 'no-reply@bceslav.io'; // The email address you want to appear as the sender
// ---------------------

const transporter = nodemailer.createTransport(EMAIL_CONFIG);

// Middleware to parse JSON in POST requests
app.use(express.json());

// Persistent User Storage
let registeredUsers = {}; // { username: { passwordHash, email, active, registrationTime } }

// Load users from file
async function loadUsers() {
    try {
        const data = await fs.readFile(USERS_FILE, 'utf-8');
        registeredUsers = JSON.parse(data);
        console.log(`Loaded ${Object.keys(registeredUsers).length} registered users.`);
    } catch (error) {
        if (error.code === 'ENOENT') {
            await fs.writeFile(USERS_FILE, '{}');
            console.log('User file not found, created new one.');
        } else {
            console.error('Error loading users:', error);
        }
    }
}

// Save users to file
async function saveUsers() {
    try {
        await fs.writeFile(USERS_FILE, JSON.stringify(registeredUsers, null, 2));
    } catch (error) {
        console.error('Error saving users:', error);
    }
}

// Simple HTML template for activation email
function getActivationEmailHtml(username, activationLink) {
    return `
        <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #ddd; border-radius: 8px; max-width: 600px; margin: auto;">
            <h2 style="color: #00c4cc;">Welcome to Bcecслав!</h2>
            <p>Dear ${username},</p>
            <p>Thank you for registering! Please click the button below to **activate your account**:</p>
            <a href="${activationLink}" style="display: inline-block; padding: 10px 20px; margin: 15px 0; font-size: 16px; color: white; background-color: #00c4cc; border-radius: 5px; text-decoration: none;">
                Activate My Account
            </a>
            <p>If the button doesn't work, you can also copy and paste the following link into your browser:</p>
            <p><small>${activationLink}</small></p>
            <p>If you did not request this, please ignore this email.</p>
            <hr style="border: none; border-top: 1px solid #eee;">
            <p style="font-size: 12px; color: #888;">Bcecлав - Fast, secure and comfortable messaging.</p>
        </div>
    `;
}

// --- EXPRESS ENDPOINTS for Registration/Login/Activation ---

// 1. Registration Endpoint
app.post('/register', async (req, res) => {
    const { username, email, password } = req.body;
    if (!username || !email || !password) {
        return res.status(400).json({ error: 'Username, email, and password are required.' });
    }
    if (registeredUsers[username]) {
        return res.status(409).json({ error: 'Username already taken.' });
    }

    try {
        const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
        
        // Generate activation token
        const activationToken = jwt.sign({ username, email }, SECRET_KEY, { expiresIn: '1d' });
        const activationLink = `${SERVER_URL}/activate?token=${activationToken}`;

        registeredUsers[username] = {
            passwordHash,
            email,
            active: false, // Account is inactive until activated
            registrationTime: new Date().toISOString()
        };
        await saveUsers();

        // Send activation email
        const emailHtml = getActivationEmailHtml(username, activationLink);

        await transporter.sendMail({
            from: SENDER_EMAIL,
            to: email,
            subject: 'Bcecлав Account Activation: Confirm Your Email',
            html: emailHtml,
            text: `Thank you for registering! Click the link to activate your account: ${activationLink}`
        });

        res.status(201).json({ message: 'Registration successful! Please check your email to activate your account.' });
    } catch (error) {
        console.error('Registration error:', error);
        // Nodemailer errors often include sensitive data, log the message only
        const errorMessage = error.responseCode === 550 ? 
            'Failed to send activation email (Check Mailtrap credentials/setup).' : 
            'Internal server error during registration.';
            
        res.status(500).json({ error: errorMessage });
    }
});

// 2. Activation Endpoint (Handles the link from the email)
app.get('/activate', async (req, res) => {
    const { token } = req.query;
    if (!token) {
        return res.status(400).send('Invalid activation link.');
    }

    try {
        const decoded = jwt.verify(token, SECRET_KEY);
        const { username } = decoded;

        if (registeredUsers[username] && !registeredUsers[username].active) {
            registeredUsers[username].active = true;
            await saveUsers();
            return res.send(`
                <div style="font-family: Arial, sans-serif; text-align: center; padding: 40px;">
                    <h1 style="color: #00c4cc;">Success!</h1>
                    <p>Account **${username}** successfully activated!</p>
                    <p>You can now close this window and log in to the Bcecлав application.</p>
                </div>
            `);
        }

        if (registeredUsers[username] && registeredUsers[username].active) {
            return res.send(`
                <div style="font-family: Arial, sans-serif; text-align: center; padding: 40px;">
                    <h1 style="color: #555;">Already Active</h1>
                    <p>Account **${username}** is already active. You can proceed to login.</p>
                </div>
            `);
        }

        res.status(404).send('User not found or activation token expired/invalid.');
    } catch (error) {
        console.error('Activation error:', error);
        res.status(400).send('Activation failed. The link may be expired or invalid.');
    }
});

// 3. Login Endpoint
app.post('/login', async (req, res) => {
    const { username, password } = req.body;
    const user = registeredUsers[username];

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
        return res.status(401).json({ error: 'Invalid username or password.' });
    }
    
    if (!user.active) {
        // Option to resend activation email if needed
        return res.status(403).json({ error: 'Account not active. Please check your email for the activation link.' });
    }

    // Generate JWT for the client to use with WebSockets
    const token = jwt.sign({ username: user.username }, SECRET_KEY, { expiresIn: '1h' }); 
    
    res.json({ message: 'Login successful!', token, username });
});


// --- CHAT LOGIC (Socket.io) ---

// Current active chat users (volatile, not persistent)
let activeUsers = {}; // { socket.id: username }
let activeNameToSocket = {}; // { username: socket.id }

io.on('connection', (socket) => {
    
    socket.on('join', (name) => {
        // 1. Check if user is registered and active
        if (!registeredUsers[name] || !registeredUsers[name].active) {
            socket.emit('message', { from: 'SERVER', text: `You must be logged in and active to join the chat.`, time: new Date().toLocaleTimeString(), private: true });
            return;
        }

        // 2. Prevent duplicate logins (disconnect old connection)
        if (activeNameToSocket[name]) {
             // Optional: disconnect the old socket to ensure only one instance is running
             const oldSocketId = activeNameToSocket[name];
             if (io.sockets.sockets.get(oldSocketId)) {
                 io.sockets.sockets.get(oldSocketId).emit('message', { from: 'SERVER', text: `You were logged out due to a new login session.`, time: new Date().toLocaleTimeString(), private: true });
                 io.sockets.sockets.get(oldSocketId).disconnect(true);
             }
        }

        // 3. Assign user to new socket
        activeUsers[socket.id] = name;
        activeNameToSocket[name] = socket.id;
        
        io.emit('message', { from: 'SERVER', text: `${name} joined the chat`, time: new Date().toLocaleTimeString(), private: false });
        io.emit('users', Object.values(activeUsers));
    });

    socket.on('send', (text) => {
        const from = activeUsers[socket.id];
        if (!from) return; // Only allow logged-in users to chat
        const payload = { from, text, time: new Date().toLocaleTimeString(), private: false };
        io.emit('message', payload);
    });

    socket.on('private', ({ to, text }) => {
        const from = activeUsers[socket.id];
        if (!from) return; // Only allow logged-in users to chat
        const toSocket = activeNameToSocket[to];
        const payload = { from, to, text, time: new Date().toLocaleTimeString(), private: true };
        
        if (toSocket) {
            // Send to target
            io.to(toSocket).emit('message', payload);
            // Send back to self for confirmation
            socket.emit('message', payload);
        } else {
            socket.emit('message', { from: 'SERVER', text: `User ${to} not found or offline`, time: new Date().toLocaleTimeString(), private: true });
        }
    });

    // File sending logic
    socket.on('file', (data) => {
        const from = activeUsers[socket.id];
        if (!from) return;
        
        const toSocket = data.to ? activeNameToSocket[data.to] : null;
        const dataWithFrom = { ...data, from };
        
        // If private, send only to target and self
        if (data.to && toSocket) {
            io.to(toSocket).emit('message', dataWithFrom);
            socket.emit('message', dataWithFrom);
        } 
        // If public, send to everyone
        else if (!data.to) {
            io.emit('message', dataWithFrom);
        }
    });

    socket.on('disconnect', () => {
        const name = activeUsers[socket.id];
        if (name) delete activeNameToSocket[name];
        delete activeUsers[socket.id];
        if (name) { // Only announce if a named user disconnected
            io.emit('message', { from: 'SERVER', text: `${name} left the chat`, time: new Date().toLocaleTimeString(), private: false });
        }
        io.emit('users', Object.values(activeUsers));
    });
});


// Serve static files and index.html for React app
// Assuming your client-side code is compiled into a 'build' directory
app.use(express.static(path.join(__dirname, 'build')));

// Catch-all: serve index.html for client-side routing
app.use((req, res) => {
    res.sendFile(path.join(__dirname, 'build', 'index.html'));
});


// Start server and load users
const PORT = process.env.PORT || 3000;
loadUsers().then(() => {
    server.listen(PORT, () => console.log(`Server running on ${SERVER_URL}`));
});