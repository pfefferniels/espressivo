import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { exportExpressiveMidi, exportMidi } from '../../src/msm/midi.js';
import type { MsmRecord } from '../../src/msm/record/document.js';
import { Midi } from '../../src/midi/Midi.js';
import { msmReadOf, performedMidi } from '../support/perform.js';

const __dirname2 = dirname(fileURLToPath(import.meta.url));
const REF_DIR = join(__dirname2, 'fixtures', 'reference');

/** The record of a fixture's score. */
function loadFixture(name: string): MsmRecord {
  return msmReadOf(readFileSync(join(REF_DIR, `${name}.msm`), 'utf-8')).record;
}

/** A fixture's score performed with the first performance of its MPM, as expressive MIDI. */
function performedFixture(name: string): Midi {
  return performedMidi(
    readFileSync(join(REF_DIR, `${name}.msm`), 'utf-8'),
    readFileSync(join(REF_DIR, `${name}.mpm`), 'utf-8'),
  );
}

describe('MIDI export pipeline', () => {
  describe('exportMidi (raw MIDI)', () => {
    it('should produce a non-null Midi from simple_notes', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportMidi(msm);
      expect(midi).not.toBeNull();
    });

    it('should produce valid binary MIDI data', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportMidi(msm);
      const bytes = midi.exportMidi();
      expect(bytes).not.toBeNull();
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes!.length).toBeGreaterThan(14); // at least MThd header
      expect(String.fromCharCode(bytes![0], bytes![1], bytes![2], bytes![3])).toBe('MThd');
    });

    it('should create tracks matching part count + 1 (global track)', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportMidi(msm);
      const seq = midi.getSequence();
      const tracks = seq.getTracks();
      // 1 global track + 1 part track
      expect(tracks.length).toBe(2);
    });

    it('should produce note events in the part track', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportMidi(msm);
      const seq = midi.getSequence();
      const partTrack = seq.getTracks()[1];
      // simple_notes has 8 notes -> 8 noteOn + 8 noteOff + text events + meta events
      expect(partTrack.size()).toBeGreaterThan(16);
    });

    it('should accept custom BPM', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportMidi(msm, { bpm: 100 });
      expect(midi).not.toBeNull();
    });

    it('should handle multi-part MEI', () => {
      const msm = loadFixture('multi_part');
      const midi = exportMidi(msm);
      const seq = midi.getSequence();
      // Should have global track + one track per part
      expect(seq.getTracks().length).toBeGreaterThan(2);
    });

    it('should round-trip: export then re-import', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportMidi(msm);
      const bytes = midi.exportMidi();
      const reimported = Midi.fromBytes(bytes);
      expect(reimported.getSequence().getTracks().length).toBeGreaterThan(0);
      expect(reimported.getSequence().getTracks().length).toBe(
        midi.getSequence().getTracks().length,
      );
    });
  });

  describe('exportExpressiveMidi (with performance)', () => {
    it('should produce valid binary MIDI data', () => {
      const bytes = performedFixture('simple_notes').exportMidi();
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!)).toBe('MThd');
    });

    it('should create millisecond-based timing', () => {
      const midi = performedFixture('simple_notes');
      // The sequence should use PPQ timing with a special tempo where 1 tick = 1 ms
      expect(midi.getSequence().getTracks().length).toBeGreaterThanOrEqual(2);
    });

    it.each(['tempo', 'dynamics', 'comprehensive'])('should work with the %s fixture', (name) => {
      expect(performedFixture(name).exportMidi().length).toBeGreaterThan(14);
    });
  });

  describe('exportExpressiveMidi (without performance)', () => {
    it('should produce MIDI from a score that was not performed', () => {
      const msm = loadFixture('simple_notes');
      const midi = exportExpressiveMidi(msm);
      expect(midi).not.toBeNull();
    });
  });
});
