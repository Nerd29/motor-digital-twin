import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import factory from './factory.js';

const app = express();
app.use(cors());
const plant = factory(app); // all motor routes and the simulation live in factory.js

await mongoose.connect(process.env.MONGO_URI);
console.log('MongoDB connected');
await plant.restore(); // settings, unfinished work orders and recent alerts

const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`API running on http://localhost:${port}`));