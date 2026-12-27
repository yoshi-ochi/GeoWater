// 撮影用 Chrome を常駐させる(シェーダーキャッシュを使い回す)
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--disable-extensions', '--disable-features=OptimizationGuideOnDeviceModel,Translate', '--renderer-process-limit=1'] });
fs.mkdirSync('shots', { recursive: true }); fs.writeFileSync('shots/ws.txt', b.wsEndpoint()); console.log('ready'); await new Promise(() => {});
