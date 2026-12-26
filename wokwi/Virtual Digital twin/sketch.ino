#include <OneWire.h>
#include <DallasTemperature.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <Wire.h>

OneWire oneWire(4);
DallasTemperature tempSensor(&oneWire);
Adafruit_MPU6050 mpu;

void setup() {
  Serial.begin(115200);
  tempSensor.begin();
  if (!mpu.begin()) {
    Serial.println("MPU6050 not found");
    while (true) delay(10);
  }
  mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
}

void loop() {
  tempSensor.requestTemperatures();
  float temperature = tempSensor.getTempCByIndex(0);

  sensors_event_t a, g, t;
  mpu.getEvent(&a, &g, &t);
  float total = sqrt(a.acceleration.x * a.acceleration.x +
                     a.acceleration.y * a.acceleration.y +
                     a.acceleration.z * a.acceleration.z);
  float vibration = fabs(total - 9.81);

  String status = "Healthy";
  if (temperature > 75 || vibration > 2) status = "Warning";
  if (temperature > 90 || vibration > 4) status = "Critical";

  Serial.printf("Temp: %.1f C | Vibration: %.2f m/s2 | %s\n",
                temperature, vibration, status.c_str());
  delay(2000);
}
