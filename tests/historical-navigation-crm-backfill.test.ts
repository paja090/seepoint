import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isHistoricalNavigationSurfaceActive,
  isHistoricalNavigationSurfaceDeinstalledByNote,
} from '@/lib/navigation/historical-crm-backfill';

test('isHistoricalNavigationSurfaceDeinstalledByNote excludes deinstalled signs while keeping re-installed signs active', () => {
  assert.equal(
    isHistoricalNavigationSurfaceDeinstalledByNote(
      'deinstalováno | Zdrojové foto: https://drive.google.com/file/d/abc'
    ),
    true
  );
  assert.equal(
    isHistoricalNavigationSurfaceDeinstalledByNote(
      'odstraněn - bude v databázi Ostrava nebo Havířov? | Zdrojové foto: IMG_0577.jpg'
    ),
    true
  );

  // Re-installed after temporary removal -> STILL ACTIVE!
  assert.equal(
    isHistoricalNavigationSurfaceDeinstalledByNote(
      'instaováno zpět, posunuto | Zdrojové foto: IMG_0518.JPG'
    ),
    false
  );
  assert.equal(
    isHistoricalNavigationSurfaceDeinstalledByNote(
      'sundána 1.10.2025 zpět | Zdrojové foto: https://drive.google.com/file/d/xyz'
    ),
    false
  );
  assert.equal(
    isHistoricalNavigationSurfaceDeinstalledByNote(
      'Zdrojové foto: https://drive.google.com/file/d/1sT5DB98z0DZ0'
    ),
    false
  );
});

test('isHistoricalNavigationSurfaceActive validates client assignment, OCCUPIED status, rent end date, and operational note', () => {
  const now = new Date('2026-12-09T12:00:00Z');

  assert.equal(
    isHistoricalNavigationSurfaceActive(
      {
        currentClientId: 'cl_outlet',
        status: 'OCCUPIED',
        note: 'Zdrojové foto: IMG_2379.JPG',
        currentRentEnd: null,
      },
      now
    ),
    true
  );

  // Deinstalled by note -> inactive
  assert.equal(
    isHistoricalNavigationSurfaceActive(
      {
        currentClientId: 'cl_outlet',
        status: 'OCCUPIED',
        note: 'deinstalováno | Zdrojové foto: IMG_2375.JPG',
        currentRentEnd: null,
      },
      now
    ),
    false
  );

  // OUT_OF_SERVICE -> inactive
  assert.equal(
    isHistoricalNavigationSurfaceActive(
      {
        currentClientId: 'cl_outlet',
        status: 'OUT_OF_SERVICE',
        note: null,
        currentRentEnd: null,
      },
      now
    ),
    false
  );

  // Past currentRentEnd -> inactive
  assert.equal(
    isHistoricalNavigationSurfaceActive(
      {
        currentClientId: 'cl_outlet',
        status: 'OCCUPIED',
        note: null,
        currentRentEnd: new Date('2026-05-01T00:00:00Z'),
      },
      now
    ),
    false
  );
});
