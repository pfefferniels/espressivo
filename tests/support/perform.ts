import type { PerformanceRecord } from '../../src/mpm/record/document.js';
import { renderedPerformancesOf } from '../../src/mpm/record/view.js';
import { readMpmRecord } from '../../src/mpm/record/xml.js';
import { performedLayout } from '../../src/mpm/render/msmTables.js';
import { perform } from '../../src/mpm/render/perform.js';
import type { RenderOptions } from '../../src/mpm/RenderOptions.js';
import type { Midi } from '../../src/midi/Midi.js';
import { exportExpressiveMidi } from '../../src/msm/midi.js';
import { readMsm, writeMsm, type MsmRead } from '../../src/msm/record/xml.js';
import { elementAt } from '../../src/prelude/index.js';
import { okValue } from './result.js';

/**
 * Performing an MSM text with an MPM text on the record path, as `performMsm` does without the
 * facade's validation: `readMsm`, `readMpmRecord`, `renderedPerformancesOf`, `perform`, and
 * `writeMsm` through `performedLayout`, and `exportExpressiveMidi` of the performed record as
 * `renderExpressiveMidi` exports it. Each fails the test where a text does not read.
 */

/**
 * The `index`-th performance of `mpm` the renderer renders. Fails where `mpm` does not read or
 * has no such performance. O(length of `mpm`).
 */
export function performanceOf(mpm: string, index = 0): PerformanceRecord {
  return elementAt(renderedPerformancesOf(okValue(readMpmRecord(mpm))), index, 'performance')
    .performance;
}

/** `text` read by `readMsm`. Fails where it does not read. O(length of `text`). */
export function msmReadOf(text: string): MsmRead {
  return okValue(readMsm(text));
}

/**
 * `msm` performed with `performance`: the performed record and the layout it is written
 * through. `msm` is as it was. O(render).
 */
export function performedRead(
  msm: MsmRead,
  performance: PerformanceRecord,
  options?: RenderOptions,
): MsmRead {
  const performed = perform(performance, msm.record, options);
  return { record: performed, layout: performedLayout(msm.layout, performed) };
}

/**
 * `msm` performed with the `index`-th performance of `mpm`, written as text. Fails where a text
 * does not read or `mpm` has no such performance. O(render).
 */
export function performedText(
  msm: string,
  mpm: string,
  options?: RenderOptions,
  index = 0,
): string {
  const { record, layout } = performedRead(msmReadOf(msm), performanceOf(mpm, index), options);
  return writeMsm(record, layout);
}

/**
 * `msm` performed with the `index`-th performance of `mpm`, exported as expressive MIDI with
 * program changes, the diagnostics of both going to `options.onDiagnostic`. Fails where a text
 * does not read or `mpm` has no such performance. O(render + entries).
 */
export function performedMidi(msm: string, mpm: string, options?: RenderOptions, index = 0): Midi {
  const { record } = performedRead(msmReadOf(msm), performanceOf(mpm, index), options);
  return exportExpressiveMidi(record, {
    generateProgramChanges: true,
    ...(options?.onDiagnostic === undefined ? {} : { onDiagnostic: options.onDiagnostic }),
  });
}
