# Smash Cross

3D 羽球對打遊戲，直接在瀏覽器裡玩，電腦和手機都可以。

**▶ 開始玩：https://ryanliu941229.github.io/smash-cross/**

- **電腦**：鍵盤移動、滑鼠瞄準，左鍵重擊（按住蓄力）、右鍵輕擊，空白鍵跳。
- **手機**：直向拿著，往上滑殺球／挑高，往下滑吊球／放網。
- 六種難度，另有「自訂」可以自己調整對手的體力、反應、速度、力量、準度。
- 可以「加入主畫面」安裝成 App，玩過一次之後沒有網路也能玩。

## 在自己電腦上執行

```
python serve.py
```

會自動用瀏覽器打開 http://localhost:8173 。加上 `--lan` 可以讓同一個 Wi-Fi 的手機連進來玩。

## 使用的資源

- [three.js](https://threejs.org/) r170（MIT 授權，放在 `vendor/`）
- 音效來源見 `sfx/SOURCES.txt`
