# Motor Digital Twin and Predictive Fault Monitor

A simulation-based prototype of a motor digital twin. A virtual motor produces sensor readings, the system detects overheating and vibration faults, and the dashboard estimates how soon a value will reach its critical limit.

> All data in this version is **simulated**. No physical sensors are connected yet.

![Dashboard](docs/dashboard.png)

## Features

- Live temperature, vibration, speed and current readings, updated every 2 seconds
- Healthy, Warning and Critical status based on thresholds
- Trend-based estimate of the time left before a critical limit (linear regression on the last 6 readings)
- Fault injection buttons (overheat, vibration, repair) and an automatic demo cycle
- Live charts and an alert history stored in MongoDB

## How it works


<img width="1600" height="900" alt="Motor Digital Twin: healthy, early warning, critical alarm and repair steps" src="https://github.com/user-attachments/assets/6fc435fc-725a-4588-9cb9-72ea62b54091" />

## Demo video

https://github.com/user-attachments/assets/8c9fd62e-c342-497b-9efd-272d885e5d6d


## Thresholds

| Status   | Temperature (°C) | Vibration (mm/s) |
|----------|------------------|------------------|
| Warning  | above 75         | above 4          |
| Critical | above 90         | above 6          |

These are demo values. A real machine needs limits taken from its datasheet, standards or measurements.

## Tech stack

Node.js, Express, MongoDB (Mongoose), Next.js, React, SVG charts

## Run it locally

You need Node.js (LTS) and a MongoDB Atlas connection string.

**Backend**

```bash
cd backend
npm install
cp .env.example .env    # then put your connection string in .env
npm start
```

**Frontend** (in a second terminal)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000

## API

| Method | Route            | Body                                  |
|--------|------------------|---------------------------------------|
| GET    | `/api/dashboard` | none                                  |
| POST   | `/api/fault`     | `{"fault": "overheat"}`, `"vibration"` or `null` |
| POST   | `/api/control`   | `{"isRunning": true, "fanSpeed": 80}` |
| POST   | `/api/auto`      | `{}`                                  |

## Limitations

- The motor model is simplified and not validated against a real motor
- The time estimate assumes a straight-line trend, so it can be early when a value is levelling off
- The API has no authentication, so it is meant for local demos

## Roadmap

- [ ] CSV export
- [ ] Online deployment
- [ ] ESP32 with DS18B20 and MPU6050 for real sensor data
- [ ] Machine learning based anomaly detection
