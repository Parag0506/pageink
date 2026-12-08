// The brief's JSON Schema is made from src/brief-schema.ts, which mirrors the contract types.
// These tests fail when the mirror and the types drift apart (at typecheck), or when the file
// on disk is not what the mirror makes now (at run time).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BRIEF_FORMAT, BRIEF_INSTRUCTIONS, GESTURE_KINDS, type InkBrief } from 'pageink-core/brief';
import { expect, expectTypeOf, test } from 'vitest';
import type * as z from 'zod';
import { briefJsonSchema, briefJsonText, inkBrief } from '../src/brief-schema';
import { sampleBrief } from './brief-sample';

test('the schema mirror is exactly the contract type', () => {
  expectTypeOf<z.input<typeof inkBrief>>().toEqualTypeOf<InkBrief>();
  expectTypeOf<z.output<typeof inkBrief>>().toEqualTypeOf<InkBrief>();
});

test('schema/brief.schema.json is up to date', () => {
  const onDisk = readFileSync(resolve(import.meta.dirname, '../schema/brief.schema.json'), 'utf8');
  // Compared as data: the repo's formatter lays the file out its own way.
  expect(JSON.parse(onDisk), 'run: corepack pnpm --filter pageink-mcp schema').toEqual(
    JSON.parse(briefJsonText()),
  );
});

test('the schema names the format, the fixed text and the gestures of the contract', () => {
  const s = briefJsonSchema() as {
    properties: Record<string, { const?: string; items?: { properties: Record<string, unknown> } }>;
  };
  expect(s.properties.format?.const).toBe(BRIEF_FORMAT);
  expect(s.properties.instructions?.const).toBe(BRIEF_INSTRUCTIONS);
  const gesture = s.properties.marks?.items?.properties.gesture as {
    properties: { kind: { enum: string[] } };
  };
  expect(gesture.properties.kind.enum).toEqual([...GESTURE_KINDS]);
});

test('a brief made to the contract passes, and a broken one does not', () => {
  const ok = sampleBrief();
  expect(inkBrief.safeParse(ok).success).toBe(true);
  const bad = sampleBrief();
  (bad.marks[0]!.gesture as { kind: string }).kind = 'circle';
  expect(inkBrief.safeParse(bad).success).toBe(false);
  const noScope = sampleBrief() as Partial<InkBrief>;
  delete noScope.scope;
  expect(inkBrief.safeParse(noScope).success).toBe(false);
});

test('marks in the new colours, eight for the pen and six for the highlighter, pass with their name and value', () => {
  for (const [name, hex] of [
    ['ink-5', '#6b3fb5'],
    ['ink-8', '#b0207a'],
    ['hi-3', '#ff9ecf'],
    ['hi-6', '#d4b8ff'],
  ] as const) {
    const b = sampleBrief();
    b.marks[0]!.color = { name, hex };
    const r = inkBrief.safeParse(b);
    expect(r.success, name).toBe(true);
    expect(r.data?.marks[0]?.color).toEqual({ name, hex });
  }
});
