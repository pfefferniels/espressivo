import { describe, it, expect } from 'vitest';
import { Msm } from '../../src/msm/Msm.js';

describe('Msm', () => {
  describe('deleteEmptyMaps', () => {
    it('should remove maps that have no children', () => {
      const msm = new Msm(
        '<msm title="T" pulsesPerQuarter="720"><global><header/><dated>' +
          '<markerMap/><keySignatureMap/></dated></global></msm>',
      );
      msm.deleteEmptyMaps();

      const dated = msm.getGlobal()!.getFirstChildElement('dated')!;
      expect(dated.getFirstChildElement('markerMap')).toBeNull();
      expect(dated.getFirstChildElement('keySignatureMap')).toBeNull();
      expect(dated.getChildCount()).toBe(0);
    });

    it('should keep maps that have children', () => {
      const msm = new Msm(
        '<msm title="T" pulsesPerQuarter="720"><global><header/><dated>' +
          '<timeSignatureMap><timeSignature date="0" numerator="4" denominator="4"/></timeSignatureMap>' +
          '<markerMap/></dated></global></msm>',
      );
      msm.deleteEmptyMaps();

      const dated = msm.getGlobal()!.getFirstChildElement('dated')!;
      expect(dated.getFirstChildElement('timeSignatureMap')).not.toBeNull();
      expect(dated.getFirstChildElement('markerMap')).toBeNull();
    });

    it('should not touch non-map elements such as score', () => {
      const msm = new Msm(
        '<msm title="T" pulsesPerQuarter="720"><global><header/><dated/></global>' +
          '<part name="P" number="1" midi.channel="0" midi.port="0"><header/><dated>' +
          '<score/><markerMap/></dated></part></msm>',
      );
      msm.deleteEmptyMaps();

      const dated = msm.getParts().get(0).getFirstChildElement('dated')!;
      expect(dated.getFirstChildElement('score')).not.toBeNull();
      expect(dated.getFirstChildElement('markerMap')).toBeNull();
    });

    it('should remove empty maps in parts as well as in global', () => {
      const msm = new Msm(
        '<msm title="T" pulsesPerQuarter="720"><global><header/><dated><markerMap/></dated></global>' +
          '<part name="P" number="1" midi.channel="0" midi.port="0"><header/><dated>' +
          '<keySignatureMap/><sequencingMap/></dated></part></msm>',
      );
      msm.deleteEmptyMaps();

      expect(msm.getGlobal()!.getFirstChildElement('dated')!.getChildCount()).toBe(0);
      expect(msm.getParts().get(0).getFirstChildElement('dated')!.getChildCount()).toBe(0);
    });

    it('should only delete the nested map, not the parent that held it (Java takes one XPath snapshot)', () => {
      // Java queries all "*Map*" elements up front and checks getChildCount() on
      // that snapshot. miscMap still has a child at that moment, so it survives
      // even though its only child (tupletSpanMap) is removed in the same pass.
      const msm = new Msm(
        '<msm title="T" pulsesPerQuarter="720"><global><header/><dated/></global>' +
          '<part name="P" number="1" midi.channel="0" midi.port="0"><header/><dated>' +
          '<miscMap><tupletSpanMap/></miscMap></dated></part></msm>',
      );
      msm.deleteEmptyMaps();

      const dated = msm.getParts().get(0).getFirstChildElement('dated')!;
      const miscMap = dated.getFirstChildElement('miscMap');
      expect(miscMap).not.toBeNull();
      expect(miscMap!.getFirstChildElement('tupletSpanMap')).toBeNull();
      expect(miscMap!.getChildCount()).toBe(0);
    });

    it('should treat a map holding only whitespace text as non-empty', () => {
      // getChildCount() counts text nodes, so a pretty-printed map is not empty.
      const msm = new Msm(
        '<msm title="T" pulsesPerQuarter="720"><global><header/><dated><markerMap>\n  </markerMap></dated></global></msm>',
      );
      msm.deleteEmptyMaps();

      expect(
        msm.getGlobal()!.getFirstChildElement('dated')!.getFirstChildElement('markerMap'),
      ).not.toBeNull();
    });
  });
});
