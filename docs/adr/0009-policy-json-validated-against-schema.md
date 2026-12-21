# 0009. Eligibility rules are JSON validated against a versioned schema

- **Status:** Accepted
- **Date:** 2026-08-27

## Context

Eligibility rules ("corporate accounts only", "KYC verified") vary by operator and change without a
release of the engine. Free-form JSON is flexible but unsafe if accepted unchecked.

## Decision

A rule (`policy_rule.rule_json`) is never accepted without validation against a `policy_schema` record
(JSON Schema). Validation happens in the service layer (Ajv), not in database checks. Schemas are
versioned: a material change is a new version, so existing rules stay bound to the one they were written
against.

## Consequences

- The database does not interpret rule JSON; the service layer and the resolution engine do.
- Validation stops at the first error, so a large or deeply nested rule cannot exhaust the server.
