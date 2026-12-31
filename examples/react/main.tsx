import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Level, SceneName, TerrainFunction } from 'geowater';
import { Shore } from './Shore';

// Heights in metres: x runs from the sea (-1) to land (1), and 0 is the mean sea level
const cove: TerrainFunction = (x, z) => 0.16 * (x - 0.55 + 0.75 * z * z);
const island: TerrainFunction = (x, z) => -0.13 + 0.2 * Math.exp(-(((x - 0.1) / 0.33) ** 2 + (z / 0.38) ** 2));
const grounds = { 'built-in': null, cove, island };

function App() {
  const [scene, setScene] = useState<SceneName>('sand');
  const [level, setLevel] = useState<Level>(2);
  const [ground, setGround] = useState<keyof typeof grounds>('cove');
  const [still, setStill] = useState(false);
  const [play, setPlay] = useState(false);
  const [error, setError] = useState('');
  return (
    <main>
      <h1>A shoreline in React</h1>
      <fieldset>
        <legend>Ground</legend>
        {(['sand', 'rock'] as const).map((s) => (
          <label key={s}>
            <input type="radio" name="scene" checked={scene === s} onChange={() => setScene(s)} /> {s}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Terrain</legend>
        {(Object.keys(grounds) as (keyof typeof grounds)[]).map((g) => (
          <label key={g}>
            <input type="radio" name="terrain" checked={ground === g} onChange={() => setGround(g)} /> {g}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Waves</legend>
        {([1, 2, 3] as const).map((l) => (
          <label key={l}>
            <input type="radio" name="level" checked={level === l} onChange={() => setLevel(l)} /> {l}
          </label>
        ))}
      </fieldset>
      {(still || play) && <button onClick={() => setPlay(!play)}>{play ? 'Show a still picture' : 'Play the waves'}</button>}
      <Shore
        scene={scene}
        level={level}
        terrain={grounds[ground]}
        motion={play ? 'full' : undefined}
        controls
        aria-label="Waves breaking on a small beach"
        style={{ display: 'block', height: 520 }}
        onStill={setStill}
        onError={(e) => setError(String(e))}
      >
        <p>Loading the water…</p>
      </Shore>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
