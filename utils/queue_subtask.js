const args = process.argv.slice(2);
let type = 'improvement';
let project = 'unassigned';
let priority = 'medium';
let prompt = '';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--type') type = args[++i];
  if (args[i] === '--project') project = args[++i];
  if (args[i] === '--priority') priority = args[++i];
  if (args[i] === '--prompt') prompt = args[++i];
}

if (!prompt) {
  console.error('Usage: node queue_subtask.js --type <type> --project "<project>" --priority <priority> --prompt "<prompt>"');
  process.exit(1);
}

async function run() {
  try {
    // 1. Authenticate with mock-backend
    const authRes = await fetch('http://localhost:8080/api/auth/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: process.env.mock-backend_USER || 'demouser',
        password: process.env.mock-backend_PASS || ''
      })
    });
    
    if (!authRes.ok) {
      throw new Error(`Auth failed: ${authRes.status}`);
    }
    const { session, user } = await authRes.json();

    // 2. Decide initial status based on type
    const isFeature = type === 'feature' || prompt.length > 500;
    const status = isFeature ? 'needs_review' : 'pending';
    
    // 3. Create the task
    const taskRes = await fetch('http://localhost:8080/api/dev-tasks', {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session}`
      },
      body: JSON.stringify({
        data: {
          type,
          status,
          description: prompt.slice(0, 150) + (prompt.length > 150 ? '...' : ''),
          project,
          priority,
          prompt,
          model: isFeature ? 'Claude Opus 4.6 (Thinking)' : 'Gemini 3.1 Pro (High)',
          tier: isFeature ? 'heavy' : 'medium',
          user: user.id,
          retry_count: 0
        }
      })
    });

    if (!taskRes.ok) {
      const errBody = await taskRes.text();
      throw new Error(`Task creation failed: ${taskRes.status} ${errBody}`);
    }

    const { data } = await taskRes.json();
    console.log(`Successfully queued subtask [${data.documentId}] under project "${project}" with status "${status}".`);

  } catch (err) {
    console.error('Error queuing subtask:', err.message);
    process.exit(1);
  }
}

run();
