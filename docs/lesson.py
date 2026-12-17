"""Read syntax only. No evaluation of user expressions."""

import ast
import math
import re


def number(node):
    if (
        isinstance(node, ast.Constant)
        and type(node.value) in (int, float)
        and abs(node.value) < 1000000
        and math.isfinite(node.value)
    ):
        return node.value
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        n = number(node.operand)
        if n is not None:
            return -n


def analyze(source):
    if (
        not isinstance(source, str)
        or len(source) > 18000
        or len(source.splitlines()) > 500
    ):
        raise ValueError()
    lines = source.split("\n")
    normalized = source
    if re.match(r"^(Web VPython|GlowScript)\s", source.strip()):
        normalized = re.sub(
            r"(?m)^([ \t]*(?:Web VPython|GlowScript)[^\n]*)",
            lambda m: "#" + m[1].strip(),
            source,
            count=1,
        )
    try:
        tree = ast.parse(normalized)
    except (SyntaxError, RecursionError, ValueError) as e:
        return {"error": getattr(e, "lineno", 1) or 1, "items": []}
    items = []

    def add(x, label, desc, new, goal):
        if x.lineno != x.end_lineno:
            return
        n = x.lineno
        b = lines[n - 1].encode()
        old = b[x.col_offset : x.end_col_offset].decode()
        if old == new or len(old) > 75:
            return
        replacement = (
            b[: x.col_offset] + new.encode() + b[x.end_col_offset :]
        ).decode()
        items.append(
            {
                "n": n,
                "kind": label,
                "concept": desc,
                "old": old,
                "new": new,
                "after": replacement,
                "goal": goal,
            }
        )

    def amount(x, k, desc, goal):
        v = number(x)
        if v is None:
            return
        if k in ("위치", "운동"):
            v = -v if v else 1
        elif k == "소리" and desc == "주파수":
            if not 80 <= v <= 1600:
                return
            v = v * 2 if v < 800 else v / 2
        elif k == "운동 속도":
            v = max(1, round(v / 2)) if v > 1 else 2
        else:
            v = round(v * 1.5, 5) if v else 1
        if isinstance(v, float) and v.is_integer():
            v = int(v)
        add(x, k, desc, str(v), goal)

    def field(key, x):
        if key in ("color", "background", "trail_color"):
            if (
                isinstance(x, ast.Attribute)
                and isinstance(x.value, ast.Name)
                and x.value.id == "color"
            ):
                add(
                    x,
                    "색깔",
                    key,
                    "color.cyan" if x.attr != "cyan" else "color.orange",
                    "원본과 예측 실험에서 사용하지 않은 세 번째 색을 지정해 보세요.",
                )
            elif (
                isinstance(x, ast.Call)
                and isinstance(x.func, ast.Name)
                and x.func.id in ("vec", "vector")
            ):
                add(
                    x,
                    "색깔",
                    key,
                    "color.orange",
                    "기본 색을 다른 색으로 만들고 무엇을 바꾸었는지 설명하세요.",
                )
        elif key in ("radius", "height", "width", "length", "thickness", "shaftwidth"):
            amount(x, "크기", key, "원래 크기보다 작게 보이도록 코드를 고쳐 보세요.")
        elif (
            key in ("pos", "axis", "size", "velocity", "v", "vel")
            and isinstance(x, ast.Call)
            and isinstance(x.func, ast.Name)
            and x.func.id in ("vec", "vector")
        ):
            for axis, a in zip("xyz", x.args):
                k = (
                    "크기"
                    if key == "size"
                    else "위치"
                    if key == "pos"
                    else "방향"
                    if key == "axis"
                    else "운동"
                )
                amount(
                    a,
                    k,
                    key + "." + axis,
                    "원본에서 다른 축의 값도 하나 바꾸고 그 효과를 설명하세요.",
                )
        elif key in ("step", "speed", "velocity", "vx", "vy", "vz", "dx", "dy", "dz"):
            amount(
                x,
                "운동",
                key,
                "처음 움직이던 방향을 유지하면서 한 번에 이동하는 거리를 줄여 보세요.",
            )
        elif key in ("freq", "frequency", "hz"):
            amount(x, "소리", "주파수", "원래 음보다 낮은 소리가 나도록 고쳐 보세요.")
        elif key in ("r", "size") and number(x) is not None:
            amount(x, "크기", key, "원래 값의 절반으로 고쳐 보고 결과를 설명하세요.")

    for x in ast.walk(tree):
        if isinstance(x, ast.keyword):
            field(x.arg, x.value)
        if isinstance(x, ast.Assign):
            for t in x.targets:
                if (
                    isinstance(t, ast.Attribute)
                    and isinstance(t.value, ast.Attribute)
                    and t.value.attr == "pos"
                ):
                    amount(
                        x.value,
                        "위치",
                        "pos." + t.attr,
                        "위치를 나타내는 좌표 중 한 값을 직접 바꾸어 보세요.",
                    )
                else:
                    field(getattr(t, "attr", getattr(t, "id", None)), x.value)
        if isinstance(x, ast.AugAssign) and ".pos" in ast.unparse(x.target):
            amount(
                x.value,
                "운동",
                ast.unparse(x.target)[:40],
                "한 번 움직이는 거리를 원래의 절반으로 줄여 보세요.",
            )
        if isinstance(x, ast.Call) and isinstance(x.func, ast.Name) and x.args:
            key = x.func.id
            a = x.args[0]
            if key == "rate":
                amount(
                    a,
                    "운동 속도",
                    "rate",
                    "반복 횟수는 유지하면서 초당 실행 횟수의 상한을 높여 보세요.",
                )
            if key in ("sound", "beep", "play_tone", "play_note"):
                if (
                    key == "play_note"
                    and isinstance(a, ast.Constant)
                    and isinstance(a.value, str)
                ):
                    add(
                        a,
                        "소리",
                        "음 이름",
                        "'G4'" if a.value != "G4" else "'C5'",
                        "다른 음을 골라 원래 소리와 비교하세요.",
                    )
                else:
                    amount(
                        a, "소리", "주파수", "원래보다 낮은 소리가 나도록 고쳐 보세요."
                    )
                if len(x.args) > 1 and 0 < (number(x.args[1]) or 0) < 3:
                    amount(
                        x.args[1],
                        "소리",
                        "지속 시간",
                        "음의 높이를 유지하며 소리의 길이를 줄여 보세요.",
                    )
    if not items:
        for x in ast.walk(tree):
            if isinstance(x, ast.Assign) and number(x.value) is not None:
                amount(
                    x.value,
                    "변수",
                    ast.unparse(x.targets[0])[:30],
                    "처음과 다른 값을 직접 정해 결과를 비교하세요.",
                )
    return {"items": sorted(items, key=lambda a: a["n"])[:80], "error": 0}
