/**
 * Week-0 probe query list (1950–2000, tier-A families).
 *
 * This is a SEARCH LIST, not knowledge-base facts: reference numbers here are
 * used only as search terms. Era ranges and feature data must be entered into
 * the real KB later, each row with a cited source (see phase1 doc §2.3).
 * A wrong number here simply shows up as "few results" in the probe output.
 */
export interface ProbeRef {
  brand: 'Rolex' | 'Omega' | 'Seiko' | 'Grand Seiko';
  family: string;
  ref: string;
  /** Other spellings seen in listing titles, e.g. "145022" for "145.022". */
  aliases?: string[];
  /** Refs that contain this ref as a prefix but are different models (e.g. 16610 vs 16610LV). */
  distinctFrom?: string[];
  /** Words that must also appear in a Japanese query (brand in katakana etc). */
  jaBrand: string;
}

export const PROBE_REFS: ProbeRef[] = [
  // Rolex Submariner
  { brand: 'Rolex', family: 'Submariner', ref: '5512', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Submariner', ref: '5513', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Submariner', ref: '1680', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Submariner', ref: '16610', distinctFrom: ['16610LV'], jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Submariner', ref: '14060', distinctFrom: ['14060M'], jaBrand: 'ロレックス' },
  // Rolex GMT-Master
  { brand: 'Rolex', family: 'GMT-Master', ref: '1675', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'GMT-Master', ref: '16750', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'GMT-Master', ref: '16700', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'GMT-Master II', ref: '16710', jaBrand: 'ロレックス' },
  // Rolex Datejust / Explorer
  { brand: 'Rolex', family: 'Datejust', ref: '1601', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Datejust', ref: '16014', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Datejust', ref: '16234', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Explorer', ref: '1016', jaBrand: 'ロレックス' },
  { brand: 'Rolex', family: 'Explorer', ref: '14270', jaBrand: 'ロレックス' },
  // Omega
  { brand: 'Omega', family: 'Speedmaster', ref: '145.022', aliases: ['145022', 'ST145.022', 'ST 145.022', 'ST145022'], jaBrand: 'オメガ' },
  { brand: 'Omega', family: 'Speedmaster', ref: '105.012', aliases: ['105012', 'ST105.012', 'ST 105.012', 'ST105012'], jaBrand: 'オメガ' },
  { brand: 'Omega', family: 'Speedmaster', ref: '3590.50', aliases: ['359050', '3590.50.00'], jaBrand: 'オメガ' },
  { brand: 'Omega', family: 'Seamaster 300', ref: '165.024', aliases: ['165024', 'ST165.024', 'ST165024'], jaBrand: 'オメガ' },
  { brand: 'Omega', family: 'Seamaster Diver 300M', ref: '2531.80', aliases: ['253180', '2531.80.00'], jaBrand: 'オメガ' },
  { brand: 'Omega', family: 'Constellation', ref: '168.005', aliases: ['168005'], jaBrand: 'オメガ' },
  { brand: 'Omega', family: 'Constellation', ref: '168.017', aliases: ['168017'], jaBrand: 'オメガ' },
  // Seiko divers
  { brand: 'Seiko', family: '62MAS', ref: '6217-8001', aliases: ['6217 8001', '62178001'], jaBrand: 'セイコー' },
  { brand: 'Seiko', family: 'Diver', ref: '6105-8110', aliases: ['6105 8110', '61058110'], jaBrand: 'セイコー' },
  { brand: 'Seiko', family: 'Diver', ref: '6309-7040', aliases: ['6309 7040', '63097040'], jaBrand: 'セイコー' },
  { brand: 'Seiko', family: 'Diver', ref: '7S26-0020', aliases: ['7S26 0020', 'SKX007'], jaBrand: 'セイコー' },
  // Grand Seiko 1960–70s
  { brand: 'Grand Seiko', family: '44GS', ref: '4420-9000', aliases: ['4420 9000', '44209000'], jaBrand: 'グランドセイコー' },
  { brand: 'Grand Seiko', family: '45GS', ref: '4520-8000', aliases: ['4520 8000', '45208000'], jaBrand: 'グランドセイコー' },
  { brand: 'Grand Seiko', family: '57GS', ref: '5722-9991', aliases: ['5722 9991', '57229991'], jaBrand: 'グランドセイコー' },
  { brand: 'Grand Seiko', family: '61GS', ref: '6146-8000', aliases: ['6146 8000', '61468000'], jaBrand: 'グランドセイコー' },
];
