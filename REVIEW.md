# Yama Ai v1.1.6 Beta — centered input, smaller greeting, two sliders

## Changes
- Composer: on small screens the textarea used `min-height:42px` with a 22px line, so the "Describe the task…" hint sat at the top of the box, above the mic/send line. Replaced with symmetric 10px top/bottom padding and `min-height: calc(22px * var(--fs) + 20px)`, so the text line is centered at any text-size setting.
- Greeting only: `.chat-empty h1` font-size reduced in all three rules (base `clamp(27px,7vw,38px)`, ≤600px `clamp(25px,7.8vw,34px)`, short screens `clamp(23px,5.6vw,31px)`). No other text changed; the appearance text-size setting is untouched.
- Tuning sliders: "Boldness" (`rSpice`) and "Answer length" (`rLength`) removed from the markup, the `ranges` list, RU/EN strings and tone-preset data. "Freedom of speech" and "Creativity" remain. Tone and answer completeness/length are left to the agent to judge from the task and context.
- Saved settings stay compatible: old `ranges` arrays load by index for the first two sliders; new saves write a 2-element array.

## Scope
No AI/backend changes. Chat and settings storage keys unchanged.

## Validation
JavaScript syntax checked. Mobile browser test (390px): greeting computed size 39px → 30.42px; typed-line center vs mic center delta 0px at 100% text size and 0px at 120%; tune sheet contains only Freedom/Creativity (old saved 11/22 preserved), saving writes `ranges:[80,22]`, reset writes `[65,60]`, tone preset applies `[35,30]` without errors; console clean. Screenshots saved outside the repo.
