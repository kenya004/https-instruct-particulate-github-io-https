import test from 'node:test';
import assert from 'node:assert/strict';
import {setLanguage, translate, localizeDocument, localizedText, localizedAttribute} from '../src/i18n.js';
import {normalizeEditorArgs} from '../src/editor_args.js';

test('editor labels, numeric diagnostics and nested errors switch both ways', () => {
  setLanguage('en');
  assert.equal(translate('断面U 移動'), 'Section U translation');
  assert.equal(translate('断面固定移動（遷移 60%）'), 'Boundary-fixed movement (60% transition)');
  assert.equal(translate('新しく重なるFace：12面 / 6組'), 'New intersecting faces: 12 / Pairs: 6');
  assert.equal(translate('3D表示を開始できません：パーツの倍率が不正です。'), 'Cannot start the 3D view: Invalid part scale.');
  setLanguage('ja');
  assert.equal(translate('断面U 移動'), '断面U 移動');
});

test('existing controls can relabel in place without changing a slider value', () => {
  const node = {dataset: {}, value: '1.2', setAttribute(name, value) {this[name] = value;}};
  setLanguage('ja');
  localizedText(node, '全体を表示');
  localizedAttribute(node, 'title', '編集を初期化');
  const document = {querySelectorAll() {return [node];}};
  setLanguage('en'); localizeDocument(document);
  assert.equal(node.textContent, 'Fit model to view');
  assert.equal(node.title, 'Reset edits');
  assert.equal(node.value, '1.2');
  setLanguage('ja'); localizeDocument(document);
  assert.equal(node.textContent, '全体を表示');
});

test('language and translated prose never change source, control or coordinate identities', () => {
  const parts = [{part_id: 0, name: 'handle', center: [0,0,0], vertices:[[0,0,0]], faces:[]}];
  const source = {source_key:'mesh', parts, scales:{'0':1.2}, offsets:{'0':[.1,0,0]}};
  const ja = normalizeEditorArgs({...source, ui_language:'ja'});
  const en = normalizeEditorArgs({...source, ui_language:'en'});
  assert.equal(ja.controls_key, en.controls_key);
  assert.equal(ja.source_key, en.source_key);
  assert.deepEqual(ja.scales, en.scales);
  assert.deepEqual(ja.offsets, en.offsets);
  setLanguage('en', {'形を大きくする近似です':'Approximate size adjustment.'});
  assert.equal(translate('形を大きくする近似です'), 'Approximate size adjustment.');
  setLanguage('ja');
});
