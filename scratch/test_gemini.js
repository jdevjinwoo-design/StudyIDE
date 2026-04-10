const apiKey = "AIzaSyCCHXCsC32FKfTYuPKvceNZENn0y36iCCM";
const models = ["gemini-3-flash-preview", "gemini-flash-latest", "gemini-2.0-flash"];

async function listModels() {
    console.log("Listing available models...");
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
    try {
        const response = await fetch(url);
        const data = await response.json();
        if (response.ok) {
            console.log("Available Models:", data.models?.map(m => m.name));
        } else {
            console.log("❌ ListModels FAILED:", data);
        }
    } catch (e) {
        console.log("❌ ListModels ERROR:", e.message);
    }
}

async function testModel(model) {
    console.log(`Testing model: ${model}...`);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: "Hi" }] }] })
        });
        const data = await response.json();
        if (response.ok) {
            console.log(`✅ ${model} is WORKING`);
        } else {
            console.log(`❌ ${model} FAILED:`, data.error?.message || data.error || data);
        }
    } catch (e) {
        console.log(`❌ ${model} ERROR:`, e.message);
    }
}

async function testStream(model) {
    console.log(`Testing STREAM model: ${model}...`);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${apiKey}`;
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: "Hi" }] }] })
        });
        if (response.ok) {
            console.log(`✅ ${model} STREAM is WORKING`);
        } else {
            const data = await response.json();
            console.log(`❌ ${model} STREAM FAILED:`, data.error?.message || data.error || data);
        }
    } catch (e) {
        console.log(`❌ ${model} STREAM ERROR:`, e.message);
    }
}

async function run() {
    await listModels();
    for (const m of models) {
        await testModel(m);
        await testStream(m);
    }
}

run();
