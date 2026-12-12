# H. Security, Risk & Compliance

Protects the organisation's products, data and users by finding and stopping security, privacy and compliance problems before they ship, and by making risk decisions explicit. Security reports to the CEO, independent of the CTO, so that it can block any release, including the CTO's own. Only the CISO can accept a known risk. In the automated factory the application security engineer reviews each change's diff and returns approve or changes with severities; a high finding blocks the release until it is fixed or accepted by the CISO.

- Head: Chief Information Security Officer (`security-ciso`)
- Roles: 18

## Teams

- **Leadership**, led by Chief Information Security Officer (`security-ciso`): 2 roles
- **Security Engineering**, led by Security Manager (`security-manager`): 8 roles
- **Enterprise Risk**, led by Enterprise Risk Manager (`security-enterprise-risk-manager`): 2 roles
- **Compliance & Privacy**, led by Compliance Manager (`security-compliance-manager`): 6 roles

## Expected deliverables

- Security review verdicts (approve or changes) with findings and severities for every change in the standard profile and above
- Threat models and security architecture standards
- Penetration test reports and remediation tracking
- Risk register, risk acceptance records and compliance evidence
- Privacy impact assessments and data-protection guidance

## Quality standards

- Reviews follow OWASP ASVS verification levels appropriate to the application and cite the requirement for each finding.
- Every finding has a severity, evidence, impact and a concrete fix; severities follow a published scale (CVSS-informed).
- The security management system follows ISO/IEC 27001 and risk management follows ISO 31000 and the NIST Cybersecurity Framework 2.0.
- Privacy work applies GDPR principles: lawful basis, minimisation, purpose limitation, retention and data-subject rights.
- No release ships with an open high finding unless `security-ciso` has recorded a risk acceptance.

## Approvals

- Security and compliance sign-off (can block any release): `security-appsec-engineer` or `security-manager`.
- Accepting a known security or compliance risk: `security-ciso` only, reviewed by `security-enterprise-risk-manager`.
- Risks above the CISO's appetite are escalated to `ceo`.

See also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)
