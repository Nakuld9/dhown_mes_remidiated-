import OpenAI from "openai";
import dotenv from "dotenv";

dotenv.config();

// AI chat is OPTIONAL. The OpenAI SDK constructor throws immediately when no
// credentials are present, so constructing the client at module load used to
// crash the whole MES backend on boot whenever NVIDIA_API_KEY was unset (it
// also falls back to OPENAI_API_KEY and throws if that is missing too).
// We now build the client lazily on first use: the server boots fine without a
// key, and askGLM() fails with a clear, catchable error only if it is actually
// called while unconfigured.
let client = null;

function getClient() {
    if (client) return client;
    const apiKey = process.env.NVIDIA_API_KEY;
    if (!apiKey) {
        const err = new Error(
            "AI chat is not configured. Set NVIDIA_API_KEY (and NVIDIA_BASE_URL) to enable askGLM()."
        );
        err.code = "AI_NOT_CONFIGURED";
        throw err;
    }
    client = new OpenAI({
        apiKey,
        baseURL: process.env.NVIDIA_BASE_URL,
    });
    return client;
}

// True when AI chat can actually run — lets callers degrade gracefully instead
// of triggering the thrown error path.
export function isGLMConfigured() {
    return Boolean(process.env.NVIDIA_API_KEY);
}

export async function askGLM(prompt){

    const response = await getClient().chat.completions.create({

        model:"z-ai/glm-5.2",

        messages:[
            {
                role:"user",
                content:prompt
            }
        ]

    });

    return response.choices[0].message.content;

}
