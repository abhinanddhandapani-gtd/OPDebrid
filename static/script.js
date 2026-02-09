document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const apiKeyInput = document.getElementById('api-key');
    const saveKeyBtn = document.getElementById('save-key-btn');
    const keyStatus = document.getElementById('key-status');
    const magnetInput = document.getElementById('magnet-link');
    const streamBtn = document.getElementById('stream-btn');
    const btnText = document.getElementById('btn-text');
    const spinner = document.getElementById('loading-spinner');
    const playerCard = document.getElementById('player-card');
    const videoTitle = document.getElementById('video-title');
    const mainPlayer = document.getElementById('main-player');
    const closePlayerBtn = document.getElementById('close-player-btn');
    const historyList = document.getElementById('history-list');
    const clearHistoryBtn = document.getElementById('clear-history-btn');
    const toast = document.getElementById('toast');

    // Constants
    const RD_API_URL = 'https://api.real-debrid.com/rest/1.0';

    // State
    let apiKey = localStorage.getItem('rd_api_key') || '';
    let history = JSON.parse(localStorage.getItem('rd_history') || '[]');

    // Initialization
    if (apiKey) {
        apiKeyInput.value = apiKey;
    }
    renderHistory();

    // Event Listeners
    saveKeyBtn.addEventListener('click', () => {
        const key = apiKeyInput.value.trim();
        if (key) {
            apiKey = key;
            localStorage.setItem('rd_api_key', key);
            showToast('API Key Saved!');
            keyStatus.style.display = 'block';
            setTimeout(() => { keyStatus.style.display = 'none'; }, 2000);
        } else {
            showToast('Please enter a valid API Key');
        }
    });

    streamBtn.addEventListener('click', async () => {
        const magnet = magnetInput.value.trim();
        if (!magnet) {
            showToast('Please enter a Magnet Link');
            return;
        }
        if (!apiKey) {
            showToast('Please save your Real-Debrid API Key first');
            return;
        }

        setLoading(true);

        try {
            // 1. Add Magnet
            const addResult = await callRD('/torrents/addMagnet', 'POST', { magnet });
            if (!addResult || !addResult.id) throw new Error('Failed to add magnet');

            const torrentId = addResult.id;

            // 2. Get Torrent Info to check files
            // Real-Debrid usually requires selecting files to start conversion/download
            // For simplicity, we'll try to select 'all' or just wait a moment and check status

            // Wait a sec for RD to process the magnet metadata
            await new Promise(r => setTimeout(r, 1000));

            const infoResult = await callRD(`/torrents/info/${torrentId}`);

            // Select all files (or specifically video files if we wanted to be fancy)
            // "all" is a valid parameter to select all files
            await callRD(`/torrents/selectFiles/${torrentId}`, 'POST', { files: 'all' });

            // 3. Poll for status until 'downloaded' matches
            let attempts = 0;
            let downloadLink = null;
            let videoName = infoResult.filename || 'Unknown Video';

            // We loop a few times to see if it's ready (cached)
            while (attempts < 10) {
                const statusCheck = await callRD(`/torrents/info/${torrentId}`);
                if (statusCheck.status === 'downloaded') {
                    // It's ready!
                    if (statusCheck.links && statusCheck.links.length > 0) {
                        downloadLink = statusCheck.links[0]; // Take the first file
                        videoName = statusCheck.filename;
                    }
                    break;
                }
                if (statusCheck.status === 'magnet_error') {
                    throw new Error('Magnet error on RD side.');
                }

                // If it's 'queued' or 'downloading', for a streaming app we generally only want instant (cached) content.
                // But for this MVP, we'll wait a bit. If it's a huge torrent, this might time out.
                attempts++;
                await new Promise(r => setTimeout(r, 1000));
            }

            if (!downloadLink) {
                throw new Error('Content not cached or ready for streaming immediately.');
            }

            // 4. Unrestrict the link to get the streamable mp4/mkv
            const unrestrictResult = await callRD('/unrestrict/link', 'POST', { link: downloadLink });

            if (!unrestrictResult || !unrestrictResult.download) {
                throw new Error('Failed to unrestrict link.');
            }

            const streamUrl = unrestrictResult.download;

            // 5. Play Video
            playVideo(videoName, streamUrl);

            // 6. Save to History
            addToHistory(videoName, streamUrl, magnet);

        } catch (error) {
            console.error(error);
            showToast('Error: ' + error.message);
        } finally {
            setLoading(false);
        }
    });

    closePlayerBtn.addEventListener('click', () => {
        mainPlayer.pause();
        mainPlayer.src = '';
        playerCard.classList.add('hidden');
    });

    clearHistoryBtn.addEventListener('click', () => {
        if (confirm('Clear all history?')) {
            history = [];
            localStorage.setItem('rd_history', JSON.stringify(history));
            renderHistory();
            showToast('History cleared');
        }
    });

    // Helper Functions
    function setLoading(isLoading) {
        if (isLoading) {
            btnText.classList.add('hidden');
            spinner.classList.remove('hidden');
            streamBtn.disabled = true;
        } else {
            btnText.classList.remove('hidden');
            spinner.classList.add('hidden');
            streamBtn.disabled = false;
        }
    }

    function playVideo(title, url) {
        videoTitle.textContent = title;
        mainPlayer.src = url;
        playerCard.classList.remove('hidden');
        playerCard.scrollIntoView({ behavior: 'smooth' });
        mainPlayer.play().catch(e => console.log('Auto-play prevented:', e));
    }

    async function callRD(endpoint, method = 'GET', data = {}) {
        // We will try to use the proxy we set up in Flask to avoid CORS issues
        // The endpoint should start with /
        const url = `${RD_API_URL}${endpoint}`;
        const headers = {
            'Authorization': `Bearer ${apiKey}`
        };

        // RD API expects form-urlencoded for POST usually, or simple query params
        // But let's try our Proxy approach

        const proxyPayload = {
            url: url,
            method: method,
            headers: headers,
            data: data
        };

        const response = await fetch('/api/proxy', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(proxyPayload)
        });

        if (!response.ok) {
            let errorMsg = 'Network response was not ok';
            try {
                const err = await response.json();
                errorMsg = err.error || JSON.stringify(err);
            } catch (e) {
                const text = await response.text();
                errorMsg = text || response.statusText;
            }
            throw new Error(errorMsg);
        }

        if (response.status === 204) {
            return {};
        }

        try {
            return await response.json();
        } catch (e) {
            console.error("Failed to parse JSON", e);
            const text = await response.text();
            console.log("Raw response:", text);
            throw new Error("Invalid JSON response from server");
        }
    }

    function addToHistory(name, streamUrl, magnet) {
        // Prevent duplicates at the top
        if (history.length > 0 && history[0].magnet === magnet) return;

        const item = {
            name: name,
            streamUrl: streamUrl,
            magnet: magnet,
            date: new Date().toLocaleString()
        };

        history.unshift(item); // Add to top
        if (history.length > 50) history.pop(); // Keep max 50

        localStorage.setItem('rd_history', JSON.stringify(history));
        renderHistory();
    }

    function renderHistory() {
        historyList.innerHTML = '';
        if (history.length === 0) {
            historyList.innerHTML = '<p style="text-align: center; color: var(--text-secondary); font-size: 0.9rem;">No history yet.</p>';
            return;
        }

        history.forEach((item, index) => {
            const div = document.createElement('div');
            div.className = 'history-item';
            div.innerHTML = `
                <div class="history-info">
                    <div class="history-name" title="${item.name}">${item.name}</div>
                    <div class="history-date">${item.date}</div>
                </div>
                <div class="history-actions">
                    <button class="play-btn" data-index="${index}">Play</button>
                </div>
            `;
            historyList.appendChild(div);
        });

        // Add event listeners to dynamic buttons
        document.querySelectorAll('.play-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const index = e.target.getAttribute('data-index');
                const item = history[index];
                if (item) {
                    // We might need to refresh the link if it expired, but for now try playing the old one
                    // Real-Debrid links do expire. A more robust app would re-unrestrict.
                    // For this MVP, we will try to play the saved URL.
                    playVideo(item.name, item.streamUrl);
                }
            });
        });
    }

    function showToast(message) {
        toast.textContent = message;
        toast.className = 'show';
        setTimeout(function () { toast.className = toast.className.replace('show', ''); }, 3000);
    }
});
