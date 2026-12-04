# 17 副以外的前段領袖（2026-10-10～11-27）

來源：swumetastats API `GET /api/matchups?startDate=2026-10-10&endDate=2026-11-27&placement=top4&minPlayers=32`（2026-11-27 抓）。**注意**：`placement=top4` 的實際意思還沒確認（可能是「打進前四的牌組的所有對局」），所以場數和勝率只當排序參考。領袖能力文字來自網站 `cards.js`。

| 領袖 | 場數 | 勝率 | 屬性 | 觀念類型（推論） |
|---|---|---|---|---|
| Han Solo \| Never Tell Me the Odds | 352 | 48.6% | Cunning+Heroism | 奇數費用牌組；領袖每輪多一次攻擊；當駕駛員部署時依奇數費用張數重置資源（資源加速） |
| Obi-Wan Kenobi \| Courage Makes Heroes | 304 | 44.4% | Command+Heroism | 經驗代幣疊加（單位越養越大）、用原力 |
| Tarfful \| Fighting From the Shadowlands | 301 | 42.2% | Command+Heroism | 棄牌造 Beast 代幣＝鋪寬；部署後是哨兵（控制） |
| Grand Admiral Thrawn \| ...How Unfortunate | 228 | 39.9% | Vigilance+Villainy | 「被擊敗時」效果用兩次＝犧牲引擎（同 Krennic／Maul OM 觀念） |
| Darth Vader \| Might of the Empire | 122 | 36.1% | Command+Villainy | 3 費以上單位都有 Raid 1＝中費進攻 |

17 副裡的領袖在同一份資料的排序：Wicket 1993 場 53.5%、Ahsoka 1798／49.6%、Krennic 1535／50.2%、Hemlock 1396／50.4%、Boba 916／47.1%、Talzin 842／55.5%、Lando 817／48.8%、Maul SR 724／48.9%。

下一步：Han Solo、Obi-Wan、Tarfful、Thrawn 這 4 個場數最多，先找它們的得名牌表（`tools/build_meta_api.js`）；加進網站前先問柏偉。

## 2026-11-27 加進網站的 4 副（本機已加，meta18～21，還沒推 GitHub）

牌表來源：swumetastats `GET /api/decklists?startDate=2026-10-10&placement=top8`（共 376 副，取這 4 個領袖名次最好的一副）。卡片效果檢查：4 副的牌網站都能自動執行（`partial`／`manual` 0 張）；規則版電腦各打 40 局沒有當掉。

| id | 牌組 | 名次 | 組成（從牌表算） | 觀念（推論，對應 concepts.md） |
|---|---|---|---|---|
| meta18 | Han Solo \| Never Tell Me the Odds／Republic City | 11-22 行星賽 #2 | 50 張**全是奇數費**（1、3、5、7）；單位 46（地 21／空 25） | 牌組限制換領袖加成：每次領袖攻擊 +1、部署成駕駛員時依奇數費張數重置資源＝**資源加速**（§3）。兩區都鋪＝對地面重的對手（路克）太空沒人擋 |
| meta19 | Obi-Wan Kenobi \| Courage Makes Heroes／The Holy City | 11-14 行星賽 #3 | 哨兵 12、升級 11、2–3 費 34 張 | **養大單位＋保護**：經驗代幣、升級疊在哨兵上，慢慢建立少數「對方處理不了的大單位」（§11 場面優勢第二種） |
| meta20 | Grand Admiral Thrawn \| ...How Unfortunate／Dendroid Wilds | 11-15 PQ #4 | **34／50 張有「被擊敗時」** | **犧牲引擎**（§4）：單位死掉＝效果再用一次。對付它：少用「小傷害慢慢磨」、優先處理領袖；它的單位被打死不一定是虧 |
| meta21 | Tarfful \| Fighting From the Shadowlands／Kachirho | 11-20 行星賽 #7 | 哨兵 12、5 費以上 37 張 | **控制＋大單位**：前期哨兵拖住、棄牌造 Beast 代幣補場面，後期大單位收尾（§1 控制方、§9 血是資源） |

心得（推論）：4 副都能用 concepts.md 現有的觀念解釋，不需要新觀念——這代表觀念的方向是對的；之後加新卡、新領袖，先看「組成統計」判斷類型，再套對應觀念。
