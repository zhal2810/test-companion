import re

with open('server.ts', 'r', encoding='utf-8') as f:
    content = f.read()

# Replace proxy caller
old_proxy = """      // Key user didahulukan; kalau tidak ada, pakai owner token (.env / CF secret).
      const callerKey = String(req.headers['x-api-key'] || '');
      const json = (await callApi2(procedure, input, callerKey || getOwnerToken(null))) 
        ?? await callCommunity(procedure, input);"""

new_proxy = """      const callerKey = String(req.headers['x-api-key'] || '');
      const activeKey = callerKey || getOwnerToken(null);
      if (!activeKey && (procedure.includes('transaction.') || procedure.includes('inventoryAccount.'))) {
        return res.status(401).json({ error: 'X-API-Key required for private procedures' });
      }
      const json = await callApi2(procedure, input, activeKey);"""

content = content.replace(old_proxy.replace('\r\n', '\n'), new_proxy)
content = content.replace(old_proxy, new_proxy)

# Replace all occurrences of realmarijn
content = content.replace('https://warera.realmarijn.nl', 'https://api2.warera.io')
content = content.replace('warera.realmarijn.nl', 'api2.warera.io')

with open('server.ts', 'w', encoding='utf-8') as f:
    f.write(content)

print('Updated server.ts successfully!')
