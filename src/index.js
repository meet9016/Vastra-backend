const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const { connectDB } = require('./db');

const dashboardRoutes = require('./routes/dashboard');
const mastersRoutes = require('./routes/masters');
const designsRoutes = require('./routes/designs');
const fabricInRoutes = require('./routes/fabricIn');
const transactionsRoutes = require('./routes/transactions');

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (req, res) => {
  const { mongoose } = require('./db');
  res.json({
    ok: true,
    service: 'VastraFlow API',
    database: 'MongoDB',
    dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    dbName: mongoose.connection.name || '',
    time: new Date().toISOString(),
  });
});

app.use('/api/dashboard', dashboardRoutes);
app.use('/api', mastersRoutes);
app.use('/api/designs', designsRoutes);
app.use('/api/fabric-in', fabricInRoutes);
app.use('/api/transactions', transactionsRoutes);

const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((err, req, res, _next) => {
  console.error(err);
  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid ID format.' });
  }
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

async function start() {
  await connectDB();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VastraFlow API running on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});
