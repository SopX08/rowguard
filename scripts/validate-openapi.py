"""Established OpenAPI 3.1 validation plus real local HTTP response-schema checks.
Development only; no hosted URL or production database is accepted.
"""
import json
import subprocess
from pathlib import Path
from openapi_spec_validator import validate_spec
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

root = Path(__file__).resolve().parent.parent
spec = json.loads((root / 'docs/openapi.json').read_text())
validate_spec(spec)
resource = Resource.from_contents(spec, default_specification=DRAFT202012)
registry = Registry().with_resource('urn:rowguard:openapi', resource)
evidence = json.loads(subprocess.check_output(
    ['node', 'scripts/api-contract-examples.mjs', '--json'], cwd=root, text=True))
for case in evidence['cases']:
    operation = spec['paths'][case['path']][case['method']]
    response = operation['responses'][str(case['status'])]
    # Resolve local references against the whole OpenAPI document using the standard registry.
    pointer = case['path'].replace('~', '~0').replace('/', '~1')
    base = f"urn:rowguard:openapi#/paths/{pointer}/{case['method']}/responses/{case['status']}"
    schema = {'$ref': base + '/content/application~1json/schema'}
    Draft202012Validator(schema, registry=registry, format_checker=FormatChecker()).validate(case['body'])
    for name, definition in response.get('headers', {}).items():
        value = case['headers'].get(name.lower())
        if definition.get('required') and value is None:
            raise AssertionError(f"{case['name']}: missing {name}")
        if value is not None:
            Draft202012Validator(definition['schema'], format_checker=FormatChecker()).validate(value)
print(f"OpenAPI 3.1 validated; {len(evidence['cases'])} actual HTTP response bodies and request-reference headers matched schemas.")
