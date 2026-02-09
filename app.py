from flask import Flask, render_template, jsonify, request
import requests

app = Flask(__name__)

@app.route('/')
def index():
    return render_template('index.html')

# Simple proxy to avoid CORS if client-side fails
@app.route('/api/proxy', methods=['POST'])
def proxy():
    try:
        data = request.json
        url = data.get('url')
        method = data.get('method', 'GET')
        headers = data.get('headers', {})
        payload = data.get('data', {})

        if method == 'POST':
            resp = requests.post(url, headers=headers, data=payload)
        else:
            resp = requests.get(url, headers=headers)
            
        # Handle cases where response is not JSON
        try:
            return jsonify(resp.json()), resp.status_code
        except Exception:
            return jsonify({'content': resp.text, 'status': 'upstream_non_json'}), resp.status_code
    except Exception as e:
        return jsonify({'error': str(e)}), 500

if __name__ == '__main__':
    app.run(debug=True, port=3000)
