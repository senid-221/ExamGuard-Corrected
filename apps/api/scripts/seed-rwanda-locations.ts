import 'dotenv/config';
import pg from 'pg';
import { normalizeRwandaProvinceName } from '../src/rwanda-locations.js';

const { Pool } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL with database-owner permissions is required for the one-time reference-data import.');
const pool = new Pool({ connectionString, ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined, max: 2 });

const endpoint = 'https://gis-server.statistics.gov.rw/server/rest/services/Hosted/Village_Boundary_2022/FeatureServer/3/query';
const fields = 'province,province_id,district,district_id,sector,sector_id,cell,cell_id,village,village_id';

async function upsertRows(client, table, columns, rows, conflictColumn, updateColumns) {
  if (!rows.length) return;
  const chunkSize = 400;
  for (let start = 0; start < rows.length; start += chunkSize) {
    const chunk = rows.slice(start, start + chunkSize);
    const values = [];
    const tuples = chunk.map((row, rowIndex) => {
      const placeholders = row.map((value, columnIndex) => {
        values.push(value);
        return '$' + (rowIndex * columns.length + columnIndex + 1);
      });
      return '(' + placeholders.join(',') + ')';
    });
    const updates = updateColumns.map(column => column + '=EXCLUDED.' + column).join(',');
    await client.query(
      'INSERT INTO public.' + table + ' (' + columns.join(',') + ') VALUES ' + tuples.join(',') +
      ' ON CONFLICT (' + conflictColumn + ') DO UPDATE SET ' + updates,
      values
    );
  }
}

async function main() {
  const client = await pool.connect();
  let imported = 0;
  try {
    for (let offset = 0; ; offset += 2000) {
      const url = new URL(endpoint);
      url.search = new URLSearchParams({
        where: '1=1', outFields: fields, returnGeometry: 'false',
        resultOffset: String(offset), resultRecordCount: '2000',
        orderByFields: 'village_id', f: 'json'
      }).toString();
      const response = await fetch(url);
      if (!response.ok) throw new Error('NISR data request failed: HTTP ' + response.status);
      const payload = await response.json();
      if (payload.error) throw new Error('NISR data request failed: ' + JSON.stringify(payload.error));
      const features = payload.features || [];
      if (!features.length) break;

      const provinces = new Map(), districts = new Map(), sectors = new Map(), cells = new Map(), villages = new Map();
      for (const feature of features) {
        const a = feature.attributes || {};
        if (!a.province_id || !a.district_id || !a.sector_id || !a.cell_id || !a.village_id ||
            !a.province || !a.district || !a.sector || !a.cell || !a.village) continue;
        provinces.set(String(a.province_id), [String(a.province_id), normalizeRwandaProvinceName(String(a.province))]);
        districts.set(String(a.district_id), [String(a.district_id), String(a.province_id), String(a.district)]);
        sectors.set(String(a.sector_id), [String(a.sector_id), String(a.district_id), String(a.sector)]);
        cells.set(String(a.cell_id), [String(a.cell_id), String(a.sector_id), String(a.cell)]);
        villages.set(String(a.village_id), [String(a.village_id), String(a.cell_id), String(a.village)]);
      }

      await client.query('BEGIN');
      try {
        await upsertRows(client, 'rwanda_provinces', ['code','name'], [...provinces.values()], 'code', ['name']);
        await upsertRows(client, 'rwanda_districts', ['code','province_code','name'], [...districts.values()], 'code', ['province_code','name']);
        await upsertRows(client, 'rwanda_sectors', ['code','district_code','name'], [...sectors.values()], 'code', ['district_code','name']);
        await upsertRows(client, 'rwanda_cells', ['code','sector_code','name'], [...cells.values()], 'code', ['sector_code','name']);
        await upsertRows(client, 'rwanda_villages', ['code','cell_code','name'], [...villages.values()], 'code', ['cell_code','name']);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      imported += features.length;
      process.stdout.write('Imported NISR village records: ' + imported + '\n');
      if (features.length < 2000) break;
    }
    const counts = await client.query(`SELECT
      (SELECT count(*)::int FROM rwanda_provinces) AS provinces,
      (SELECT count(*)::int FROM rwanda_districts) AS districts,
      (SELECT count(*)::int FROM rwanda_sectors) AS sectors,
      (SELECT count(*)::int FROM rwanda_cells) AS cells,
      (SELECT count(*)::int FROM rwanda_villages) AS villages`);
    process.stdout.write('Rwanda location import complete: ' + JSON.stringify(counts.rows[0]) + '\n');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
