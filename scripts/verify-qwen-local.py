import os
import requests

def main():
    # Read environment variables
    base_url = os.getenv("QWEN_BASE_URL", "http://127.0.0.1:8080/v1")
    api_key = os.getenv("QWEN_API_KEY")

    if not api_key:
        print("Error: QWEN_API_KEY is not set in the environment.")
        return 1

    # Test GET /models
    models_url = f"{base_url}/models"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json"
    }

    try:
        response = requests.get(models_url, headers=headers, timeout=10)
        if response.status_code != 200:
            print(f"GET /models failed with status code {response.status_code}: {response.text}")
            return 1
        models = response.json()
        if "data" not in models or not isinstance(models["data"], list):
            print("GET /models response does not contain valid data.")
            return 1
    except Exception as e:
        print(f"Error calling GET /models: {str(e)}")
        return 1

    # Test POST /chat/completions
    chat_url = f"{base_url}/chat/completions"
    payload = {
        "model": "qwen3-30b-a3b",
        "messages": [{"role": "user", "content": "Hello, this is a test."}],
        "stream": False
    }

    try:
        response = requests.post(chat_url, headers=headers, json=payload, timeout=10)
        if response.status_code != 200:
            print(f"POST /chat/completions failed with status code {response.status_code}: {response.text}")
            return 1
        result = response.json()
        if "choices" not in result or not isinstance(result["choices"], list) or len(result["choices"]) == 0:
            print("POST /chat/completions response does not contain valid choices.")
            return 1
        if "content" not in result["choices"][0]["message"]:
            print("POST /chat/completions response does not contain content in the first choice.")
            return 1
        print("All tests passed successfully.")
        return 0
    except Exception as e:
        print(f"Error calling POST /chat/completions: {str(e)}")
        return 1

if __name__ == "__main__":
    import sys
    sys.exit(main())
