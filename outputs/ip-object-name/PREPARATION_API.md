# GLB・編集要求からパーツリストを作成するAPI

元のSegmentDesign3Dを変更せず、別のWindows UIから利用するための追加APIです。
VLMによる名前推定と、その名前・編集要求を入力するテキストLLMの呼び出しをWSL側で順に実行します。
両方にGeminiを利用しますが、LLMのパーツリスト作成に画像やGLBは渡しません。
APIキーは既存の`ip_object_name/local_settings.py`を使用します。

パーツリスト生成と同じLLM応答で、本体・パーツ間の付属関係・接続方式・基準側も推定します。入力は従来どおり物体名と編集要求のテキストだけです。セグメント後の形状分類や、追加のLLM呼び出しは行いません。

同じ応答で、編集要求に必要なパラメータをパーツごとに選びます。候補は`uniform_scale`（一様倍率）、`translate_u`・`translate_v`（接続平面内の移動）、`translate_n`（法線方向の移動）の4種類です。選択結果は`parts[].edit_parameters`、日本語の理由は`parts[].parameter_reason`へ保存します。操作欄がない領域も分割と表示に含め、自動追従のためだけに移動操作を選ばせません。

### 編集パラメータ選択への更新

起動中のAPIを`Ctrl+C`で停止し、次の2ファイルを更新します。依存パッケージとAPIキーの変更はありません。

```bash
cd ~/git/instruct-particulate
bundle='/mnt/c/Users/mrkab/Documents/Codex/2026-09-26/https-instruct-particulate-github-io-https/outputs/ip-object-name/ip_object_name'
cp "$bundle/planning.py" "$bundle/part-plan-system-prompt.md" ip_object_name/
source .venv/bin/activate
export IP_OBJECT_NAME_MODEL=gemini-3.8-flash
export IP_PART_PLANNER_MODEL=gemini-3.8-flash
export BLENDER_BIN=/usr/bin/blender
python -m uvicorn ip_object_name.workflow_api:app --host 127.0.0.1 --port 8004 --workers 1
```

WindowsのStreamlitも再起動し、「パーツ構成を作成」から分析・分割をやり直してください。選択のない旧結果は互換表示として全操作を出し、その旨をUIに表示します。旧結果の読み込み時に新しいLLM呼び出しは行いません。

大きさの変更は一様倍率だけ、平面内移動はU・V、押し引き・食い込み深さの調整はNを選びます。U/V/Nの一方向が指定された場合はその操作だけ、自由な3次元移動を明示した場合は3軸を選びます。方向不明だけを理由に全軸を選ばず、要求と構造から最も近い少数の移動操作を選び、方向の仮定を明記します。完全に対応する操作がない場合も、編集対象には既存の候補から最も近いパラメータを少なくとも一つ選びます。例えば「長さだけ変更」には一様倍率を近似として提示し、太さも同時に変わることを理由と警告に記します。回転や穴あけなどが実装済みであるかのようには説明しません。選択はLLMの意味解釈であり、形状を測定して保証する処理ではありません。3D表示の3軸の矢印は、パラメータ選択とは独立して表示します。

Geminiへ送るスキーマには配列の`minItems`・`maxItems`を含めません。接続情報を追加した大きなスキーマでは、これらが`too many states for serving`の400エラーを起こす場合があるためです。パーツ1～32件・警告10件以下・接続64件以下の条件は指示文で伝え、返答後にPythonで検証します。必須項目・型・接続方式の定義は維持します。

既に配置済みの環境を今回の接続方針に対応させる場合は、起動中のAPIを`Ctrl+C`で停止し、次の3ファイルを更新してから再起動してください。追加の依存パッケージはありません。

```bash
cd ~/git/instruct-particulate
bundle='/mnt/c/Users/mrkab/Documents/Codex/2026-09-26/https-instruct-particulate-github-io-https/outputs/ip-object-name/ip_object_name'
cp "$bundle/planning.py" "$bundle/part-plan-system-prompt.md" "$bundle/segmentation.py" ip_object_name/
source .venv/bin/activate
export IP_OBJECT_NAME_MODEL=gemini-3.8-flash
export IP_PART_PLANNER_MODEL=gemini-3.8-flash
export BLENDER_BIN=/usr/bin/blender
python -m uvicorn ip_object_name.workflow_api:app --host 127.0.0.1 --port 8004 --workers 1
```

Windows側のStreamlitも再起動し、「パーツ構成を作成」から新しい構成を生成して分割してください。古い保存結果には接続方針がなく、従来の手動設定を使用します。

名前推定と同時に上方向を推定し、回転・接地する処理を追加しました。
Windows UIで使用する前に、[自動姿勢合わせの更新手順](AUTO_ORIENTATION.md)でWSL側を更新してください。

## WSLへ配置する

起動中のフォルダ監視を`Ctrl+C`で停止してください。
監視とこのAPIは同じモデル保存先を使うため、同時起動時は処理要求が409になります。

```bash
cd ~/git/instruct-particulate
source .venv/bin/activate

bundle='/mnt/c/Users/mrkab/Documents/Codex/2026-09-26/https-instruct-particulate-github-io-https/outputs/ip-object-name'
cp "$bundle/ip_object_name/planning.py" ip_object_name/
cp "$bundle/ip_object_name/workflow_api.py" ip_object_name/
cp "$bundle/ip_object_name/segmentation.py" ip_object_name/
cp "$bundle/ip_object_name/connectivity.py" ip_object_name/
cp "$bundle/ip_object_name/boundary_postprocessing.py" ip_object_name/
cp "$bundle/ip_object_name/ccs_postprocessing.py" ip_object_name/
cp "$bundle/ip_object_name/part-plan-system-prompt.md" ip_object_name/
cp "$bundle/requirements-object-name.txt" .
pip install -r requirements-object-name.txt
```

上記はパーツリストAPIの基本配置です。自動姿勢合わせには前述の追加更新が必要です。
`credentials.py`、`local_settings.py`、既存の入力モデルは上書きしません。

## 起動

```bash
export IP_OBJECT_NAME_MODEL=gemini-3.8-flash
export IP_PART_PLANNER_MODEL=gemini-3.8-flash
export BLENDER_BIN=/usr/bin/blender

python -m uvicorn ip_object_name.workflow_api:app \
  --host 127.0.0.1 --port 8004 --workers 1
```

以前の名前推定APIを8004で動かしている場合は、それを停止してから起動してください。
名前推定モデルとリスト作成モデルは、上記の環境変数で別々に指定できます。
APIキーをWindows側へコピーする必要はありません。
このAPIには認証機能を設けていないため、PC内の利用に限定します。
Windows側からはWSLのlocalhost転送を使い、`http://localhost:8004`へ接続します。

## UI表示の英語切替

Windowsのメイン画面右上とサイドバーに言語切替ボタンがあります。固定ラベルはWindowsの`ui_en.json`を使い、生成された日本語の物体名・説明・警告は表示用に翻訳します。元のパーツ構成・セグメント・編集座標は変更しません。

既存APIを`Ctrl+C`で停止し、翻訳用の2ファイルを配置して再起動してください。新しい依存パッケージやAPIキーは不要です。

```bash
cd ~/git/instruct-particulate
bundle='/mnt/c/Users/mrkab/Documents/Codex/2026-09-26/https-instruct-particulate-github-io-https/outputs/ip-object-name/ip_object_name'
cp "$bundle/ui_translation.py" "$bundle/workflow_api.py" ip_object_name/
source .venv/bin/activate
export IP_OBJECT_NAME_MODEL=gemini-3.8-flash
export IP_PART_PLANNER_MODEL=gemini-3.8-flash
export BLENDER_BIN=/usr/bin/blender
python -m uvicorn ip_object_name.workflow_api:app --host 127.0.0.1 --port 8004 --workers 1
```

`POST /ui/translate`へ`{"texts":["翻訳したい表示文"]}`を送り、同じ順序の`translations`を受け取ります。1回32件までをまとめ、既存のパーツ構成用モデルで英訳します。入力文字列は命令として扱わず翻訳対象のデータとして渡します。認識やセグメント、モデル保存先のロックは実行しません。Windows側で翻訳をセッション内に保持し、同じ文章は再送しません。未翻訳の新しい説明があるときだけAPIを呼びます。

この翻訳処理にはGemini APIの利用が発生します。翻訳できない場合は英語で通知し、元の日本語の保存データは保持します。ブラウザの入力欄の要求文や、ダウンロードする元データを英訳して書き換える処理ではありません。

## 呼び出しの順序

1. `POST /models`へGLB・編集要求・上方向をmultipart/form-dataで送信する。
2. 受信した`model_id`を使って`POST /models/{model_id}/recognize`を呼び出す。
3. `POST /models/{model_id}/parts`へ編集要求をJSONで送る。

今回のWindows UIは、この順序を一回のボタン操作で実行します。
登録したGLB・上方向・接続先が同じなら、編集要求を変更しても同じモデルIDと推定名を再利用します。
UIを再起動・再読込した場合、セッション情報が消えるため新しい登録になります。

| エンドポイント | 入力 | 出力 |
|---|---|---|
| `GET /health` | なし | 生存状態・使用モデルID |
| `POST /models` | `file`、`edit_request`、`up_dir` | 登録情報、`model_id` |
| `GET /models/{model_id}` | モデルID | 現在の登録情報 |
| `POST /models/{model_id}/recognize` | モデルID | 推定名・登録情報 |
| `POST /models/{model_id}/parts` | `{"edit_request": "編集要求"}` | パーツ構成 |
| `POST /models/{model_id}/plans/{plan_id}/segment` | 推論設定のJSON（空オブジェクト可） | 分割結果・取得先URL |

名前推定の失敗後に明示して再試行する場合は`/recognize?retry=true`を使用します。
UIの再実行ボタンはこの指定を使います。処理が完了していればVLMを再呼び出ししません。

## パーツリスト

`parts`の各項目は、0から連番の`part_id`、分割用の英語`name`と`description`、日本語の`label`、編集対象を示す`is_edit_target`を持ちます。
新しい応答では`edit_parameters`と`parameter_reason`も必須です。`is_edit_target=false`のパーツのリストは空とし、未実装ID・重複・対象外パーツの操作指定をPythonで拒否します。新しい応答で編集対象の操作が空の場合も拒否し、近い候補の選択漏れを成功扱いにしません。旧保存結果の2項目省略・空の操作リストは読み込めます。Geminiへ渡すスキーマにもこの4種類だけを定義し、配列の長さ制限は返答後に検証します。
`part_names`は分割用名称だけの配列です。物体名・要求文・LLMモデルID・実行IDも結果に含みます。
`editing_policy`には次の情報を保存し、分割直後・2辺共有補正・CCS補正の`parts.json`にも引き継ぎます。英語のパーツ名を同じプラン内の`part_id`へ変換して保持します。

| 項目 | 内容 |
|---|---|
| `base_part_id` | 中心となる構造上の本体。リスト順や編集対象の有無だけでは決めない |
| `relations[].parent_id / child_id` | 構造上の本体・付属側、または連続領域の階層 |
| `relationship / mode` | `continuous / blend`＝なじませ、`attachment / cap_union`＝閉鎖・延長・Boolean結合 |
| `reference_part_id / deform_part_id` | 閉鎖・延長での基準側と変形側。なじませはWindows側で編集元の各変形量へ適用する |
| `reason` | 編集要求に基づく日本語の判定理由 |

構造上の本体と、編集で変形する側は別の情報です。本体を編集する要求では本体が変形側になることもあります。同じパーツ間の接続箇所が複数でも意味的な関係は一件とし、既存の共有境界検出で各接続箇所へ適用します。一領域だけの構成は、その領域を本体とし、関係リストを空にします。

未知のパーツ名、重複関係、階層の循環、不正な基準側をLLM応答の検証で拒否します。推定した関係が実際の分割境界にない場合はUIで通知し、接続を生成しません。逆に推定にない共有境界は、確認可能な「閉鎖して再結合」の初期設定として表示します。
一つのモデルに対して、要求文ごとに異なるパーツ構成を保存できます。
モデルIDは同じでも、パーツIDの対応はプランごとに決まるので、編集対象は`model_id + plan_id + part_id`で区別します。

```text
data/models/<model_id>/
  input.glb
  metadata.json
  edit_request.json
  recognition/...
  planning/
    part_plan.json                 最新の成功結果
    <plan_id>/
      request.json                 名前・要求文・モデル設定
      system_prompt.md             実際の指示文
      part_plan.json               成功したパーツ構成
      error.json                   失敗時の記録
```

物体名の推定が終わっていない場合は、パーツリストを生成しません。
物体名が`不明`の場合もエラーを返します。
名前の推定が成功し、その後のリスト作成だけに失敗した場合は、元モデルと推定名を保持します。

この段階のパーツ構成は、名前と要求文に基づく候補です。実形状との対応は未検証です。
LLMには、物体名から構成部品を考え、編集要求に応じて分割粒度を決めるよう指示しています。
全領域をいずれか一つのパーツへ割り当てる重複のない構成とし、未編集領域も含めます。
形状変更後に接続先の位置を独立に調整する必要がある場合、そのパーツを分離する方針です。
ただし、領域の網羅性・非重複性・接続関係の維持を幾何学的に検証する機能ではありません。
パーツ構成の確認後、別ボタンからセグメンテーションを実行できます。
配置手順、出力データ、制約は[SEGMENTATION.md](SEGMENTATION.md)を参照してください。
分割後の任意のCCS補正と比較については[CCS_POSTPROCESSING.md](CCS_POSTPROCESSING.md)を参照してください。
形状編集・接続・出力はWindows側の[パーツ編集](../SegmentDesign3D-IP/EDITING.md)で行います。関節種別の生成は行いません。

## 検証

既存テストを含めてAPIのアップロード、モデルIDの受け渡し、要求変更、保存、エラー処理を検証しています。
BlenderとGemini呼び出しはモックです。実際のWSLとの通信とLLM出力品質は、上記のAPIを起動して確認してください。
