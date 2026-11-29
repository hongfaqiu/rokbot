#!/usr/bin/env python3
"""Deterministic COPY/ADD patches; original bytes are read from the user's input.

Recipes are the complete reconstruction of one target from the original bytes. A recipe without
`replacements` may only append to the original (the byte-identical baseline is kept); a recipe with
`replacements` may also replace ranges in the middle of the original, and then `ops` must replay every
original byte that no replacement covers, in order (see docs/BYTEPATCH_RUNTIME_DESIGN.md).
"""
import argparse
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path
from difflib import SequenceMatcher

SCHEMA = 'rokbot-bytepatch/v1'
ACCEPTED_SCHEMAS = (SCHEMA,)
MAX_BYTES = 512 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def file_digest(path):
    hasher = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            hasher.update(chunk)
    return hasher.hexdigest()


def index_source(source, width=32, stride=16):
    result = {}
    for offset in range(0, len(source) - width + 1, stride):
        key = source[offset:offset + width]
        # Repetitive padding needs one location, not millions of alternatives.
        candidates = result.setdefault(key, [])
        if len(candidates) < 4:
            candidates.append(offset)
    return result


def create(source, target, index=None):
    if max(len(source), len(target)) > MAX_BYTES:
        raise ValueError('Patch input exceeds supported size')
    if index is None:
        index = index_source(source)
    ops = []
    cursor = pending = 0
    while cursor < len(target):
        best_start = best_length = 0
        for offset in index.get(target[cursor:cursor + 32], []):
            length = 32
            limit = min(len(source) - offset, len(target) - cursor)
            while length + 4096 <= limit and source[offset + length:offset + length + 4096] == target[cursor + length:cursor + length + 4096]:
                length += 4096
            while length < limit and source[offset + length] == target[cursor + length]:
                length += 1
            if length > best_length:
                best_start, best_length = offset, length
        if not best_length:
            cursor += 1
            continue
        # Include the unaligned prefix in COPY, keeping it out of ADD payloads.
        while cursor > pending and best_start and source[best_start - 1] == target[cursor - 1]:
            cursor -= 1
            best_start -= 1
            best_length += 1
        if pending < cursor:
            ops.append(['add', base64.b64encode(target[pending:cursor]).decode('ascii')])
        if ops and ops[-1][0] == 'copy' and ops[-1][1] + ops[-1][2] == best_start:
            ops[-1][2] += best_length
        else:
            ops.append(['copy', best_start, best_length])
        cursor += best_length
        pending = cursor
    if pending < len(target):
        ops.append(['add', base64.b64encode(target[pending:]).decode('ascii')])
    recipe = dict(schema=SCHEMA, sourceSha256=digest(source), targetSha256=digest(target),
                  sourceBytes=len(source), targetBytes=len(target), ops=ops)
    if apply(source, recipe) != target:
        raise AssertionError('Generated patch failed round-trip')
    return recipe


def _replacement_plan(recipe, source_length):
    """Validate `replacements` against the original and return [(start, end, store, bytes)] in order."""
    replacements = recipe.get('replacements')
    if replacements is None:
        return []
    if not isinstance(replacements, list):
        raise ValueError('Invalid patch replacements')
    plan, previous_start, previous_end = [], 0, 0
    for entry in replacements:
        if not isinstance(entry, dict) or set(entry) != {'from', 'store', 'bytes'}:
            raise ValueError('Invalid patch replacement')
        span, store, length = entry['from'], entry['store'], entry['bytes']
        if (not isinstance(span, list) or len(span) != 2 or type(span[0]) is not int or type(span[1]) is not int
                or not 0 <= span[0] <= span[1] <= source_length):
            raise ValueError('Replacement range outside the original')
        if type(store) is not int or type(length) is not int or length < 0:
            raise ValueError('Invalid patch replacement')
        if span[0] < previous_end or (plan and span[0] < previous_start):
            raise ValueError('Overlapping replacement')
        previous_start, previous_end = span[0], span[1]
        plan.append((span[0], span[1], store, length))
    return plan


def check_reconstructed_in_order(ops, plan, source_length):
    """Every original byte not replaced is copied, in order, around its stored replacement.

    `plan` is `_replacement_plan` output: `(start, end, store, bytes)` tuples in source order.
    The operation at `store` holds the replacement; every other original byte must be covered by
    consecutive `copy` operations in ascending order, up to the end of the original. Past that end
    only appended `add` operations are allowed.
    """
    index = original = 0
    for start, end, store, _length in plan:
        while index < store:
            operation = ops[index]
            if not isinstance(operation, list) or len(operation) != 3 or operation[0] != 'copy':
                raise ValueError('Patch does not reconstruct the original in order')
            if operation[1] != original or operation[2] < 1 or operation[1] + operation[2] > start:
                raise ValueError('Patch does not reconstruct the original in order')
            original = operation[1] + operation[2]
            index += 1
        operation = ops[index]
        if not isinstance(operation, list) or len(operation) != 2 or operation[0] != 'add' or original != start:
            raise ValueError('Patch does not reconstruct the original in order')
        original = end
        index += 1
    remaining = ops[index:]
    for operation in remaining:
        if not isinstance(operation, list):
            raise ValueError('Patch does not reconstruct the original in order')
        if operation[0] == 'copy' and original < source_length:
            if len(operation) != 3 or operation[1] != original or operation[2] < 1 \
                    or operation[1] + operation[2] > source_length:
                raise ValueError('Patch does not reconstruct the original in order')
            original = operation[1] + operation[2]
        elif operation[0] == 'add' and original == source_length:
            pass  # the append after the original's end
        else:
            raise ValueError('Patch does not reconstruct the original in order')
    if original != source_length:
        raise ValueError('Patch does not reconstruct the original in order')


def check_replacement_stores(ops, plan):
    """`store` must point at the add operation whose decoded bytes are the replacement payload."""
    for _, _, store, length in plan:
        if not 0 <= store < len(ops):
            raise ValueError('Invalid patch replacement')
        operation = ops[store]
        if not isinstance(operation, list) or len(operation) != 2 or operation[0] != 'add':
            raise ValueError('Invalid patch replacement')
        if len(base64.b64decode(operation[1], validate=True)) != length:
            raise ValueError('Invalid patch replacement')


class PatchSource:
    """One immutable input may feed many recipes; each still checks its own pin."""
    def __init__(self, data):
        self._source = memoryview(bytes(data))
        self.sha256 = digest(self._source)

    def write_verified(self, recipe, stream):
        # The caller owns an unpublished staging stream until the final digest matches.
        source = self._source
        if recipe.get('schema') not in ACCEPTED_SCHEMAS:
            raise ValueError('Unsupported patch schema')
        if len(source) != recipe['sourceBytes'] or self.sha256 != recipe['sourceSha256']:
            raise ValueError('Unsupported original: SHA-256 mismatch')
        size = recipe['targetBytes']
        if type(size) is not int or not 0 <= size <= MAX_BYTES:
            raise ValueError('Invalid output size')
        ops = recipe['ops']
        if not isinstance(ops, list):
            raise ValueError('Invalid patch operation')
        plan = _replacement_plan(recipe, len(source))
        if plan:
            check_replacement_stores(ops, plan)
            check_reconstructed_in_order(ops, plan, len(source))
        written, hasher = 0, hashlib.sha256()
        for op in ops:
            if not isinstance(op, list):
                raise ValueError('Invalid patch operation')
            if op[0] == 'copy' and len(op) == 3:
                start, length = op[1:]
                if type(start) is not int or type(length) is not int or start < 0 or length < 1 or start + length > len(source):
                    raise ValueError('Invalid COPY range')
                data = source[start:start + length]
            elif op[0] == 'add' and len(op) == 2 and isinstance(op[1], str):
                data = base64.b64decode(op[1], validate=True)
            else:
                raise ValueError('Invalid patch operation')
            written += len(data)
            if written > size:
                raise ValueError('Patch output overflow')
            if stream.write(data) != len(data):
                raise OSError('Incomplete patch output write')
            hasher.update(data)
        if written != size or hasher.hexdigest() != recipe['targetSha256']:
            raise ValueError('Patch output verification failed')


def replacements(source, target, edits):
    """Declare middle-of-file edits as `[start, end, bytes]` and rebuild the recipe's operation list.

    `edits` are disjoint, non-empty `(start, end, payload)` ranges of `source`. The target is the
    original with those ranges replaced, optionally followed by an append (bytes after both files'
    end). Returns the replacement declarations a runtime recipe stores.
    """
    edits = sorted(edits, key=lambda edit: edit[0])
    replaced = create_target_from_edits(source, edits)
    if len(target) < len(replaced) or not target.startswith(replaced):
        raise AssertionError('Edits do not produce the target')
    appended = target[len(replaced):]
    ops, plan = [], []
    cursor = 0
    for start, end, payload in edits:
        if end <= start:
            raise ValueError('Replacement range is empty')
        if start > cursor:
            _append_copy(ops, cursor, start)
        ops.append(['add', base64.b64encode(payload).decode('ascii')])
        plan.append(dict(zip(('from', 'store', 'bytes'), ([start, end], len(ops) - 1, len(payload)))))
        cursor = end
    if cursor < len(source):
        _append_copy(ops, cursor, len(source))
    if appended:
        ops.append(['add', base64.b64encode(appended).decode('ascii')])
    return ops, plan


def _append_copy(ops, start, end):
    if end <= start:
        return
    if ops and ops[-1][0] == 'copy' and ops[-1][1] + ops[-1][2] == start:
        ops[-1][2] += end - start
    else:
        ops.append(['copy', start, end - start])


def create_target_from_edits(source, edits):
    parts, cursor = [], 0
    for start, end, payload in edits:
        if start < cursor or end > len(source):
            raise ValueError('Replacement range outside the original')
        parts.append(source[cursor:start])
        parts.append(payload)
        cursor = end
    parts.append(source[cursor:])
    return b''.join(parts)


def create_runtime(source, edits, appended=b''):
    """A runtime recipe: `source` with every source range in `edits` replaced by its payload."""
    edits = sorted(edits, key=lambda edit: edit[0])
    target = create_target_from_edits(source, edits) + appended
    if max(len(source), len(target)) > MAX_BYTES:
        raise ValueError('Patch input exceeds supported size')
    ops, plan = replacements(source, target, edits)
    recipe = dict(schema=SCHEMA, sourceSha256=digest(source), targetSha256=digest(target),
                  sourceBytes=len(source), targetBytes=len(target), ops=ops, replacements=plan)
    if apply(source, recipe) != target:
        raise AssertionError('Generated patch failed round-trip')
    return recipe


def apply(source, recipe):
    result = io.BytesIO()
    PatchSource(source).write_verified(recipe, result)
    return result.getvalue()


def load(path):
    with gzip.open(path, 'rb') as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError('Patch exceeds supported size')
    return json.loads(data)


def save(path, recipe):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(json.dumps(recipe, separators=(',', ':')).encode(), mtime=0))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['create', 'apply', 'create-runtime'])
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--target', type=Path)
    parser.add_argument('--patch', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Output already exists')
    source = args.source.read_bytes()
    if args.command == 'create':
        if not args.target:
            parser.error('create requires --target')
        save(args.output, create(source, args.target.read_bytes()))
    elif args.command == 'create-runtime':
        if not args.target:
            parser.error('create-runtime requires --target')
        # The edits are the differing ranges of the original; bytes after both files' end are the
        # ordinary append. Everything else must be a replacement of existing original bytes.
        target = args.target.read_bytes()
        appended = target[len(source):] if target.startswith(source) else b''
        edits = [(i1, i2, target[j1:j2]) for tag, i1, i2, j1, j2 in SequenceMatcher(None, source[:len(source) - len(appended)], target[:len(source) - len(appended)], autojunk=False).get_opcodes() if tag != 'equal']
        if any(i1 == i2 for i1, i2, _ in edits):
            raise ValueError('create-runtime edits must replace original bytes')
        save(args.output, create_runtime(source, edits, appended))
    else:
        if not args.patch:
            parser.error('apply requires --patch')
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(apply(source, load(args.patch)))
