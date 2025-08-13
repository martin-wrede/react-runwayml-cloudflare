// --- START OF FILE functions/ai.js (Final Working Version) ---

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Runway-Version' } });
  }

  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }
  
  // Safety check for your Cloudflare settings
  if (!env.RUNWAYML_API_KEY || !env.R2_PUBLIC_URL || !env.IMAGE_BUCKET) {
    const errorMsg = 'CRITICAL FIX REQUIRED: Your Cloudflare project settings are incomplete. Please ensure RUNWAYML_API_KEY and R2_PUBLIC_URL environment variables are set, AND the IMAGE_BUCKET R2 binding is active.';
    console.error(errorMsg);
    return new Response(JSON.stringify({ success: false, error: errorMsg }), { status: 500 });
  }

  try {
    const contentType = request.headers.get('content-type') || '';

    // --- Block A: Handles the initial file upload to start generation ---
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const prompt = formData.get('prompt');
      const imageFile = formData.get('image');

      if (!prompt || !imageFile) throw new Error('Request is missing prompt or image file.');

      // 1. Upload the image to R2
      const key = `uploads/${Date.now()}-${imageFile.name}`;
      await env.IMAGE_BUCKET.put(key, imageFile.stream(), { httpMetadata: { contentType: imageFile.type } });
      const imageUrlForRunway = `${env.R2_PUBLIC_URL}/${key}`;
      
      // 2. Prepare the API payload using the structure from your working example
      const config = {
        name: 'Gen3 Alpha Turbo',
        body: {
          model: 'gen3a_turbo',
          promptText: prompt, // Use the prompt from the form
          promptImage: imageUrlForRunway, // Use the new R2 URL
          seed: Math.floor(Math.random() * 4294967295),
          watermark: false,
          duration: 4, // Set to 4 seconds
          ratio: '1280:768'
        }
      };

      // 3. Use the exact "shotgun" API logic that you proved works
      let lastError = null;
      const apiUrls = ['https://api.runwayml.com/v1/image_to_video', 'https://api.dev.runwayml.com/v1/image_to_video'];
      
      for (const apiUrl of apiUrls) {
        try {
          const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${env.RUNWAYML_API_KEY}`,
              'X-Runway-Version': '2024-11-06', // Using the header from your working example
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(config.body),
          });

          const data = await response.json();
          if (response.ok) {
            // Success! Return the task ID so the frontend can start polling.
            return new Response(JSON.stringify({ success: true, taskId: data.id, status: data.status }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });
          } else {
            lastError = { apiUrl, status: response.status, data };
          }
        } catch (fetchError) {
          lastError = { apiUrl, error: fetchError.message };
        }
      }

      // If we get here, all API calls failed.
      throw new Error(`All generation attempts failed. Last error: ${JSON.stringify(lastError)}`);
    }
    
    // --- Block B: Handles subsequent status checks ---
    else if (contentType.includes('application/json')) {
      const body = await request.json();
      const { taskId, action } = body;

      if (action !== 'status' || !taskId) throw new Error('Invalid status check request.');
      
      const apiUrls = ['https://api.runwayml.com/v1/tasks', 'https://api.dev.runwayml.com/v1/tasks'];
      
      for (const baseUrl of apiUrls) {
        try {
          const response = await fetch(`${baseUrl}/${taskId}`, {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${env.RUNWAYML_API_KEY}`, 'X-Runway-Version': '2024-11-06' },
          });

          const data = await response.json();
          if (response.ok) {
            // Success! Return the status.
            return new Response(JSON.stringify({
              success: true, status: data.status, progress: data.progress,
              videoUrl: data.output?.[0] || null, failure: data.failure || null,
            }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });
          }
        } catch (error) { /* Ignore error and try the next URL */ }
      }
      
      throw new Error(`Failed to check task status for task ID: ${taskId}`);
    } 
    
    else { throw new Error(`Invalid request content-type.`); }

  } catch (error) {
    console.error('Error inside Cloudflare Function:', error.message);
    return new Response(JSON.stringify({ success: false, error: error.message }), { status: 500 });
  }
}