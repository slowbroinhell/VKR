const http = require('http');
const serverUrl = new URL('http://localhost:3001/api/data');
const INTERVAL_MS = 10000; // 10 секунд

function arduinoRandom(min, max) {
  // random(200, 260) -> 200 ... 259
  return Math.floor(Math.random() * (max - min)) + min;
}

function readTemperature() {
  return arduinoRandom(200, 260) / 10.0;
}

function readHumidity() {
  return arduinoRandom(500, 700) / 10.0;
}

function sendData() {
  const temp = readTemperature();
  const hum = readHumidity();

  const payload = JSON.stringify({
    temperature: temp,
    humidity: hum,
    humidity2: hum
  });

  const options = {
    hostname: serverUrl.hostname,
    port: serverUrl.port,
    path: serverUrl.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload)
    }
  };

  const req = http.request(options, (res) => {
    let body = '';
    res.on('data', chunk => body += chunk);
    res.on('end', () => {
      if (res.statusCode === 200) {
        console.log(`Отправлено: ${payload} -> код ${res.statusCode}`);
      } else {
        console.log(`Ошибка: код ${res.statusCode}, ответ: ${body}`);
      }
    });
  });

  req.on('error', (err) => {
    console.log(`Ошибка соединения: ${err.message}`);
  });

  req.write(payload);
  req.end();
}

console.log('Начинаем отправку данных каждые 10 секунд.\n');

sendData();
setInterval(sendData, INTERVAL_MS);