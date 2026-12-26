// Virtual motor: ei object-tai amader "digital twin" er current state
export const machine = { temperature: 52, wear: 0, fanSpeed: 50, isRunning: true, fault: null };
// const machine: machine নামে একটা জিনিস বানালাম
// { ... }: এর ভেতরে motor এর সব তথ্য (এটাকে object বলে)
// temperature: 52: শুরুতে গরম 52°C
// wear: 0: কোনো ক্ষয় নেই
// fanSpeed: 50: fan অর্ধেক জোরে
// isRunning: true: motor চালু
// fault: null: কোনো সমস্যা নেই (null মানে খালি)
// export: অন্য file (server.js) যেন এটা ব্যবহার করতে পারে

const noise = (size) => (Math.random() - 0.5) * size;


// nextReading() function: motor এর পরবর্তী reading generate করে
export function nextReading() {
  const m = machine;

  // Temperature dhire dhire ekta target er dike jay
  let target = 52 - (m.fanSpeed - 50) * 0.2 + (m.fault === 'overheat' ? 45 : 0);
  if (!m.isRunning) target = 28; // bondho thakle room temperature
  m.temperature += 0.1 * (target - m.temperature) + noise(1);

  // Bearing wear dhire bare, fault bondho korle kome
  m.wear = m.fault === 'vibration' ? Math.min(1, m.wear + 0.05) : Math.max(0, m.wear - 0.1);
  //Math.min আর Math.max কেন?
// Math.min(1, x) = দুটোর মধ্যে ছোটটা নাও। ফলে মান কখনো 1 এর উপরে যায় না।
// Math.max(0, x) = দুটোর মধ্যে বড়টা নাও। ফলে মান কখনো 0 এর নিচে যায় না।

  const on = m.isRunning ? 1 : 0;
  return {
    temperature: +m.temperature.toFixed(1),// temperature এ on * নেই, কারণ motor বন্ধ করলেও সে সাথে সাথে ঠান্ডা হয় না।
    vibration: +(on * (1.2 + Math.random() * 0.6 + m.wear * 6)).toFixed(2),
    rpm: on * Math.round(1500 + noise(40)),//toFixed(2) মানে দশমিকের পর ২ ঘর। Math.round মানে পূর্ণ সংখ্যা, যেমন 1497.6 → 1498।
    current: +(on * (5.2 + noise(0.4) + m.wear * 0.8)).toFixed(2),//   bearing ক্ষয় হলে ঘষা বাড়ে, তাই current ও একটু বেশি টানে (wear * 0.8)।
  };


}

export function getStatus({ temperature, vibration }) {
  if (temperature > 90 || vibration > 6) return 'Critical';
  if (temperature > 75 || vibration > 4) return 'Warning';
  return 'Healthy';
}
