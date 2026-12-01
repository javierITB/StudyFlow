import { describe, expect, it } from 'vitest';
import {
  applyLineDelta,
  compressString,
  computeLineDelta,
  computeSha256,
  decompressString,
} from '../backupEngine';

describe('backupEngine - Deltas, Compresión y Deduplicación', () => {
  it('reconstruye exactamente un documento tras múltiples ediciones usando computeLineDelta y applyLineDelta', () => {
    const body = Array.from({ length: 25 }, (_, i) => `<p>Párrafo académico número ${i + 1} con contenido extenso de investigación.</p>`);
    const v1 = [
      '<h1>Tesis de Grado</h1>',
      ...body,
      '<p>Conclusión inicial.</p>',
    ].join('\n');

    const v2 = [
      '<h1>Tesis de Grado</h1>',
      ...body.slice(0, 12),
      '<p>Párrafo 13 editado con nueva cita bibliográfica (APA 7).</p>',
      ...body.slice(13),
      '<p>Conclusión inicial.</p>',
    ].join('\n');

    const delta12 = computeLineDelta(v1, v2);
    const reconstructedV2 = applyLineDelta(v1, delta12);
    expect(reconstructedV2).toBe(v2);

    // En un documento real, el delta debe ser mucho más pequeño que guardar el documento completo
    const deltaJsonSize = JSON.stringify(delta12).length;
    expect(deltaJsonSize).toBeLessThan(v2.length * 0.25);
  });

  it('comprime y descomprime contenido sin pérdida de información', async () => {
    const original = '<p>Contenido académico repetitivo para probar compresión. </p>'.repeat(40);
    const { compressedData, rawSize, storedSize } = await compressString(original);
    expect(rawSize).toBeGreaterThan(0);
    expect(storedSize).toBeLessThan(rawSize);
    const restored = await decompressString(compressedData);
    expect(restored).toBe(original);
  });

  it('genera hashes SHA-256 determinísticos para deduplicación CAS', async () => {
    const h1 = await computeSha256('documento idéntico');
    const h2 = await computeSha256('documento idéntico');
    const h3 = await computeSha256('documento distinto');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1.length).toBeGreaterThan(10);
  });
});
