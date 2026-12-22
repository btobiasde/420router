# Peak and off-peak prices

Some providers charge more at certain hours. 420router bills each request with the rate that is valid when it is recorded, so statistics and spend limits are correct at any time of day.

## Built in

| Provider | Models | Peak hours (UTC) | Peak price |
| --- | --- | --- | --- |
| DeepSeek | V4.1 Flash, V4 Pro | Mon-Fri 01:00-04:00 and 06:00-10:00, except Chinese public holidays | double |
| OpenCode Go | DeepSeek V4.1 Flash, V4.1 Flash Fast, V4 Pro | Mon-Fri 01:00-04:00 and 06:00-10:00 | double |
| Alibaba Model Studio (international) | DeepSeek V4.1 Flash, V4 Pro 0813, V4 Flash 0731 | same as DeepSeek | double |
| OpenRouter | DeepSeek V4.1 Flash 1214, V4 Pro 0813 | same as DeepSeek | double |

As of 22 December 2026. The Chinese public holidays of 2027 are included.

The GLM Coding Plan and the Xiaomi MiMo Token Plan use less quota at certain hours. The Pricing page shows these hours as well. They do not change any dollar amount.

## Your own rates

Under **Pricing** you can edit the rates of every model and turn on **Peak hours** with a time zone, up to 14 time windows and separate rates. The page shows whether it is peak right now and when that changes. Costs that are already recorded stay as they are.

![Pricing page with peak hours](screenshots/peak-pricing.png)
