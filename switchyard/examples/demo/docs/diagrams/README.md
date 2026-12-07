# Trains

| train | cars | doc |
|---|---|---|
| intake-demo | web.submit_intake_form → aws.confirm_receipt → salesforce.document_processed | [intake-demo.md](intake-demo.md) |
| support-escalation | web.submit_support_request → mailsac.acknowledgement → jira.support_issue → slack.support_notice → jira.escalation | [support-escalation.md](support-escalation.md) |
| support-request | web.submit_support_request → mailsac.acknowledgement → jira.support_issue → slack.support_notice | [support-request.md](support-request.md) |
| upload-receipt | web.submit_intake_form → aws.confirm_receipt → web.check_status | [upload-receipt.md](upload-receipt.md) |
