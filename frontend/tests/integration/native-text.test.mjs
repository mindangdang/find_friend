import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rawTextIssues } from '../../../scripts/check-native-text.mjs';

test('detects raw text and zero rendered as children of native containers', () => {
  assert.equal(rawTextIssues('<View>unexpected</View>').length, 1);
  assert.equal(rawTextIssues('<Pressable><>{items.length && <T>OK</T>}</></Pressable>').length, 1);
  assert.equal(rawTextIssues('<Row>{show ? <T>OK</T> : "unexpected"}</Row>').length, 1);
  assert.equal(rawTextIssues('<View>{"" && <T>Optional description</T>}</View>').length, 1);
  assert.deepEqual(rawTextIssues('<View>{items.length > 0 && <T>OK</T>}</View>'), []);
});
