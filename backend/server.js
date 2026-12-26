import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { machine, nextReading, getStatus } from './simulator.js';

const Telemetry = mongoose.model('Telemetry', new mongoose.Schema({
  temperature: Number, vibration: Number, rpm: Number, current: Number, status: String,
  // 1 din por purono data nije delete hobe, jate free database bhore na jay
  timestamp: { type: Date, default: Date.now, expires: 86400 },
}));

const Alert = mongoose.model('Alert', new mongoose.Schema({
  severity: String, message: String,
  createdAt: { type: Date, default: Date.now },
}));

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/dashboard', async (req, res) => {
  const readings = await Telemetry.find().sort({ timestamp: -1 }).limit(30).lean();
  const alerts = await Alert.find().sort({ createdAt: -1 }).limit(10).lean();
  res.json({ machine, readings: readings.reverse(), alerts });
});

let auto = true;

app.post('/api/auto', (req, res) => {
  auto = true;
  res.json({ auto });
});

app.post('/api/fault', (req, res) => {
  const { fault } = req.body;
  if (![null, 'overheat', 'vibration'].includes(fault)) return res.status(400).json({ error: 'Unknown fault' });
    auto = false;
  machine.fault = fault;
  res.json(machine);
});

app.post('/api/control', (req, res) => {
  const { isRunning, fanSpeed } = req.body;
  if (typeof isRunning === 'boolean') machine.isRunning = isRunning;
  if (Number.isFinite(fanSpeed)) machine.fanSpeed = Math.min(100, Math.max(0, fanSpeed));
  res.json(machine);
});

await mongoose.connect(process.env.MONGO_URI);
console.log('MongoDB connected');


// কোন fault কতক্ষণ চলবে
const scenario = [
  { fault: null,        seconds: 20 },
  { fault: 'overheat',  seconds: 60 },
  { fault: null,        seconds: 60 },
  { fault: 'vibration', seconds: 60 },
  { fault: null,        seconds: 30 },
];
let step = 0;
let elapsed = 0;

function autoDemo() {
  machine.fault = scenario[step].fault;
  elapsed += 2;
  if (elapsed >= scenario[step].seconds) {
    elapsed = 0;
    step = (step + 1) % scenario.length; // শেষ হলে আবার প্রথম থেকে
  }
}

let lastStatus = 'Healthy';
setInterval(async () => {
  try {
    if (auto) autoDemo();
    const reading = nextReading();
    const status = getStatus(reading);
    await Telemetry.create({ ...reading, status });
    // Status bodlale tobei alert
    if (status !== lastStatus && status !== 'Healthy') {
      await Alert.create({ severity: status, message: `Temp ${reading.temperature} C, vibration ${reading.vibration} mm/s` });
    }
    lastStatus = status;
    console.log(`Status: ${status}, Reading:`, reading);
  } catch (err) {
    console.error(err.message);
  }
}, 2000);

const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`API running on http://localhost:${port}`));
