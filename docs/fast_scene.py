"""VPyTest의 정적 장면을 위한 제한된 명령 트리. 소스는 실행하지 않습니다."""

import ast

ALLOWED = {
    "Module",
    "ImportFrom",
    "alias",
    "Assign",
    "AugAssign",
    "Name",
    "Load",
    "Store",
    "Constant",
    "Attribute",
    "Call",
    "keyword",
    "Expr",
    "BinOp",
    "UnaryOp",
    "USub",
    "Add",
    "Sub",
    "Mult",
    "Div",
    "Mod",
    "FloorDiv",
    "Pow",
    "Compare",
    "Lt",
    "LtE",
    "Gt",
    "GtE",
    "Eq",
    "NotEq",
    "In",
    "BoolOp",
    "And",
    "Or",
    "If",
    "For",
    "Break",
    "List",
    "Tuple",
    "Subscript",
    "FunctionDef",
    "arguments",
    "arg",
    "Return",
}


def instructions(source):
    if not isinstance(source, str) or not 0 < len(source) <= 18000:
        return None
    try:
        tree = ast.parse(source)
        if not tree.body or ast.unparse(tree.body[0]) != "from vpython import *":
            return None
        for i, node in enumerate(ast.walk(tree)):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id
                in {
                    "sound",
                    "sleep",
                    "rate",
                    "input",
                }
            ):
                return None
            if (
                isinstance(node, ast.Attribute)
                and isinstance(node.ctx, ast.Store)
                and (not isinstance(node.value, ast.Name) or node.value.id != "scene")
            ):
                return None
            if isinstance(node, ast.ImportFrom) and node is not tree.body[0]:
                return None
            if i > 1400 or type(node).__name__ not in ALLOWED:
                return None
            if isinstance(node, ast.Constant) and type(node.value) not in (
                bool,
                int,
                float,
            ):
                return None
            if isinstance(node, ast.Constant) and not abs(node.value) <= 10**8:
                return None
            if isinstance(node, ast.FunctionDef):
                a = node.args
                if (
                    node.decorator_list
                    or node.returns
                    or getattr(node, "type_params", [])
                    or a.defaults
                    or a.vararg
                    or a.kwarg
                    or a.kwonlyargs
                    or a.posonlyargs
                    or any(x.annotation for x in a.args)
                    or len(node.body) != 1
                    or not isinstance(node.body[0], ast.Return)
                ):
                    return None
            if isinstance(node, ast.For) and node.orelse:
                return None
        # break 위치, 중복 인수 등 구문 트리만으로 잡지 못하는 오류도 기존 실행기로 보냅니다.
        compile(tree, "<scene>", "exec")
        return [convert(n) for n in tree.body[1:]]
    except (SyntaxError, ValueError, TypeError, OverflowError, RecursionError):
        return None


def convert(node):
    if isinstance(node, ast.AST):
        return {
            "kind": type(node).__name__,
            **{
                key: convert(value)
                for key, value in ast.iter_fields(node)
                if key not in ("ctx", "type_comment", "kind")
            },
        }
    if isinstance(node, list):
        return [convert(x) for x in node]
    return node
