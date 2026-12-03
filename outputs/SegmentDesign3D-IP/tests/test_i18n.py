import ast
import copy
import re
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from streamlit.testing.v1 import AppTest

from backend_client import BackendClient, BackendError
from i18n import CATALOG, FIELD, JAPANESE, local_english
from test_connections import connection_fixture
from test_preparation import part_plan


APP = str(Path(__file__).resolve().parents[1] / 'app.py')


class LocalizationTests(unittest.TestCase):
    def test_main_language_button_works_without_using_the_sidebar(self):
        app = AppTest.from_file(APP, default_timeout=30).run()
        main_button = app.button(key='ui_language_toggle_main')
        self.assertEqual(main_button.label, 'English')
        self.assertFalse(main_button.disabled)
        self.assertTrue(any(b.key == 'ui_language_toggle_main' for b in app.main.get('button')))
        with patch.object(BackendClient, 'translate') as translate:
            main_button.click().run()
            self.assertEqual(app.session_state['ui_language'], 'en')
            self.assertEqual(app.button(key='ui_language_toggle_main').label, 'Switch to Japanese')
            self.assertEqual(app.button(key='ui_language_toggle').label, 'Switch to Japanese')
            app.button(key='ui_language_toggle_main').click().run()
            self.assertEqual(app.session_state['ui_language'], 'ja')
            translate.assert_not_called()
        self.assertFalse(app.exception)

    def test_catalog_covers_static_python_messages_and_keeps_template_fields(self):
        for source, translated in CATALOG.items():
            self.assertFalse(JAPANESE.search(translated), source)
            self.assertEqual(set(FIELD.findall(source)), set(FIELD.findall(translated)), source)
        for path in Path(APP).parent.glob('*.py'):
            tree = ast.parse(path.read_text(encoding='utf-8-sig'))
            def check(node):
                if isinstance(node, ast.JoinedStr):
                    count = 0; text = ''
                    for item in node.values:
                        if isinstance(item, ast.Constant): text += item.value
                        else: text += '{' + str(count) + '}'; count += 1
                    if JAPANESE.search(text): self.assertIn(text, CATALOG, str(path))
                    return
                if isinstance(node, ast.Constant) and isinstance(node.value, str) and JAPANESE.search(node.value):
                    self.assertIn(node.value, CATALOG, str(path))
                for child in ast.iter_child_nodes(node): check(child)
            check(tree)

    def test_dynamic_numeric_diagnostics_are_local_without_translation_calls(self):
        cases = [
            ('新しく重なるFace：12面 / 6組', 'New intersecting faces: 12 / Pairs: 6'),
            ('handle: 断面の非平面性が大きいため保留しました（11.7%、上限2.0%）。',
             'handle: Deferred because the section is too nonplanar (11.7%; limit 2.0%).'),
            ('一様倍率、U移動', 'Uniform scale, U translation'),
            ('X（上）', 'X (up)'),
        ]
        for source, expected in cases:
            self.assertEqual(local_english(source), expected)

    def test_switch_preserves_upload_request_and_keyed_input_settings(self):
        _, artifacts = connection_fixture()
        app = AppTest.from_file(APP, default_timeout=30).run()
        app.get('file_uploader')[0].set_value(('input.glb', artifacts['parts.glb'], 'model/gltf-binary')).run()
        app.text_area(key='edit_request').set_value('取っ手を太くしたい').run()
        app.selectbox(key='up_dir').set_value('-Y').run()
        app.toggle(key='auto_orient').set_value(False).run()
        with patch.object(BackendClient, 'translate') as translate:
            app.button(key='ui_language_toggle').click().run()
            self.assertEqual(app.session_state['ui_language'], 'en')
            self.assertEqual(app.text_area(key='edit_request').value, '取っ手を太くしたい')
            self.assertEqual(app.selectbox(key='up_dir').value, '-Y')
            self.assertFalse(app.toggle(key='auto_orient').value)
            self.assertEqual(app.get('file_uploader')[0].value.getvalue(), artifacts['parts.glb'])
            self.assertEqual(app.text_area(key='edit_request').label, 'Editing request')
            for item in [*app.caption, *app.subheader, *app.button]:
                value = getattr(item, 'label', None) or getattr(item, 'value', '')
                self.assertFalse(JAPANESE.search(str(value)))
            translate.assert_not_called()
            app.button(key='ui_language_toggle').click().run()
        self.assertEqual(app.text_area(key='edit_request').label, '編集要求')
        self.assertFalse(app.exception)

    def test_completed_plan_and_mesh_edit_survive_round_trip_and_translation_is_cached(self):
        manifest, artifacts = connection_fixture()
        for p in manifest['parts']:
            p.update(is_edit_target=p['part_id'] == 1, edit_parameters=['uniform_scale'] if p['part_id'] == 1 else [],
                     parameter_reason='寸法を一様に調節します' if p['part_id'] == 1 else '追従するため操作を省略します')
        request = 'Make the middle section bigger.'
        plan = {**part_plan(request), 'model_id': manifest['model_id'], 'plan_id': manifest['plan_id'],
                'parts': copy.deepcopy(manifest['parts']), 'part_names': [p['name'] for p in manifest['parts']],
                'summary': '中央の領域を拡大し、両側を追従させます', 'warnings': ['接続形状の検証が必要です']}
        app = AppTest.from_file(APP, default_timeout=60).run()
        app.get('file_uploader')[0].set_value(('input.glb', artifacts['parts.glb'], 'model/gltf-binary')).run()
        app.text_area[0].set_value(request).run()
        with patch.object(BackendClient, 'register', return_value={'model_id': manifest['model_id']}) as register, \
             patch.object(BackendClient, 'recognize', return_value={'object_name': '工具'}) as recognize, \
             patch.object(BackendClient, 'plan', return_value=plan) as planner, \
             patch.object(BackendClient, 'segment', return_value=manifest) as segment, \
             patch.object(BackendClient, 'download_artifact', side_effect=lambda result, name: artifacts[name]), \
             patch.object(BackendClient, 'translate', side_effect=lambda texts: {'translations': ['Tool' if t == '工具' else 'Translated explanation' for t in texts]}) as translate:
            app.button(key="prepare_parts").click().run()
            app.button(key='segment').click().run()
            key = app.session_state['part_editing']['source_key']
            app.selectbox(key=f'movement_mode_{key}').set_value('入力XYZ').run()
            event = {'source_key': key, 'sequence': 1, 'scales': {'0':1., '1':1.2, '2':1.}}
            with patch('part_editor._component', return_value=event): app.run()
            before_vertices = [p.vertices.copy() for p in app.session_state['part_editing']['edited_parts']]
            before_plan = copy.deepcopy(app.session_state['preparation']['plan'])
            calls = [f.call_count for f in (register, recognize, planner, segment)]
            with patch('part_editor._component', return_value=None) as component:
                app.button(key='ui_language_toggle').click().run()
                self.assertEqual(component.call_args.kwargs['ui_language'], 'en')
                self.assertEqual(app.selectbox(key=f'movement_mode_{key}').value, '入力XYZ')
                self.assertEqual(app.selectbox(key=f'movement_mode_{key}').options, ['Fitted section plane', 'Input XYZ'])
                app.button(key='ui_language_toggle').click().run()
                app.button(key='ui_language_toggle').click().run()
            self.assertEqual(translate.call_count, 1)
            self.assertEqual([f.call_count for f in (register, recognize, planner, segment)], calls)
        state = app.session_state['part_editing']
        self.assertEqual(state['scales']['1'], 1.2)
        self.assertEqual(app.session_state['preparation']['plan'], before_plan)
        for vertices, part in zip(before_vertices, state['edited_parts']):
            np.testing.assert_array_equal(vertices, part.vertices)
        self.assertFalse(app.exception)
        self.assertFalse(app.error)

    def test_translation_failure_is_english_and_retries_only_on_request(self):
        app = AppTest.from_file(APP, default_timeout=30).run()
        _, artifacts = connection_fixture()
        app.get('file_uploader')[0].set_value(('input.glb', artifacts['parts.glb'], 'model/gltf-binary')).run()
        app.text_area[0].set_value('edit').run()
        with patch.object(BackendClient, 'register', return_value={'model_id':'a'*32}), \
             patch.object(BackendClient, 'recognize', return_value={'object_name':'工具'}), \
             patch.object(BackendClient, 'plan', return_value=part_plan('edit')):
            app.button(key="prepare_parts").click().run()
        with patch.object(BackendClient, 'translate', side_effect=BackendError('offline')) as translate:
            app.button(key='ui_language_toggle').click().run()
            app.run()
            self.assertEqual(translate.call_count, 1)
            self.assertTrue(any('could not be translated' in w.value for w in app.warning))
        with patch.object(BackendClient, 'translate', side_effect=lambda texts: {'translations':['English explanation' for _ in texts]}) as translate:
            app.button(key='retry_ui_translation').click().run()
            self.assertEqual(translate.call_count, 1)
        self.assertFalse(app.session_state.get('ui_translation_error', False))
        self.assertFalse(app.exception)


if __name__ == '__main__':
    unittest.main()
