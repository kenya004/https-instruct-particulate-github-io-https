import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from ip_object_name import core
from ip_object_name.ui_translation import translate_ui_texts
from ip_object_name.workflow_api import create_app


class UITranslationTests(unittest.TestCase):
    def test_translation_preserves_order_and_uses_only_text_in_one_call(self):
        client = MagicMock()
        client.models.generate_content.return_value = SimpleNamespace(text=json.dumps({'translations':['Tool', 'Increase the handle size.']}))
        with patch('google.genai.Client') as constructor, patch('ip_object_name.core._api_key', return_value='test-key'):
            constructor.return_value.__enter__.return_value = client
            output = translate_ui_texts(['工具', '取っ手を拡大します'], model='planner-model')
        self.assertEqual(output['translations'], ['Tool', 'Increase the handle size.'])
        args = client.models.generate_content.call_args.kwargs
        self.assertEqual(json.loads(args['contents']), {'texts':['工具', '取っ手を拡大します']})
        self.assertEqual(args['model'], 'planner-model')
        client.models.generate_content.assert_called_once()

    def test_invalid_translations_fail_without_retries(self):
        for value in ([], [''], ['工具'], ['one', 'two'], 'text'):
            with self.subTest(value=value):
                client = MagicMock()
                client.models.generate_content.return_value = SimpleNamespace(text=json.dumps({'translations':value}))
                with patch('google.genai.Client') as constructor, patch('ip_object_name.core._api_key', return_value='test-key'):
                    constructor.return_value.__enter__.return_value = client
                    with self.assertRaises(core.VLMError): translate_ui_texts(['工具'], model='model')
                client.models.generate_content.assert_called_once()

    def test_api_translates_without_recognizing_segmenting_or_writing_model_data(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runner = MagicMock()
            app = create_app(core.Settings(root/'repo', root/'legacy'), models_root=root/'models',
                             planner_model='translation-model', segmentation_runner=runner)
            with TestClient(app) as client, patch('ip_object_name.workflow_api.translate_ui_texts', return_value={'translations':['Tool']}) as translate:
                response = client.post('/ui/translate', json={'texts':['工具']})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json(), {'translations':['Tool']})
                translate.assert_called_once_with(['工具'], model='translation-model')
                self.assertFalse((root/'models').exists())
                runner.assert_not_called()
                for texts in ([], [''], ['x'*4001], ['x']*33):
                    self.assertEqual(client.post('/ui/translate', json={'texts':texts}).status_code, 422)
                self.assertEqual(translate.call_count, 1)


if __name__ == '__main__':
    unittest.main()
