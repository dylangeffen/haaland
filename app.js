// Fuzzy matching for קשת אגמון
function normalizeHebrew(str) {
    // Remove spaces, normalize characters
    return str
        .replace(/\s+/g, '') // Remove all spaces
        .replace(/ך/g, 'כ')  // Final kaf to regular kaf
        .replace(/ם/g, 'מ')  // Final mem to regular mem
        .replace(/ן/g, 'נ')  // Final nun to regular nun
        .replace(/ף/g, 'פ')  // Final pe to regular pe
        .replace(/ץ/g, 'צ') // Final tsade to regular tsade
        .toLowerCase();
}

function levenshteinDistance(str1, str2) {
    const m = str1.length;
    const n = str2.length;

    // Create a matrix
    const dp = Array(m + 1).fill(null).map(() => Array(n + 1).fill(0));

    // Initialize first column and row
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    // Fill in the rest
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            if (str1[i - 1] === str2[j - 1]) {
                dp[i][j] = dp[i - 1][j - 1];
            } else {
                dp[i][j] = 1 + Math.min(
                    dp[i - 1][j],     // deletion
                    dp[i][j - 1],     // insertion
                    dp[i - 1][j - 1]  // substitution
                );
            }
        }
    }

    return dp[m][n];
}

function isSpecialName(input) {
    const targetName = "קשת אגמון";
    const normalizedInput = normalizeHebrew(input);
    const normalizedTarget = normalizeHebrew(targetName);

    // Check exact match (after normalization)
    if (normalizedInput === normalizedTarget) {
        return true;
    }

    // Check Levenshtein distance for typos
    // Allow up to 2 character differences for minor typos
    const distance = levenshteinDistance(normalizedInput, normalizedTarget);
    if (distance <= 2) {
        return true;
    }

    // Also check if input contains the name with some variations
    const variations = [
        "קשתאגמון",
        "קשת אגמן",
        "קשתאגמן",
        "קשת אגמונ",
        "קשת  אגמון", // double space
        "קשת אגמוון",
        "קשט אגמון",
        "קשת עגמון"
    ];

    for (const variation of variations) {
        if (normalizedInput === normalizeHebrew(variation)) {
            return true;
        }
    }

    return false;
}

function getRandomPlayer() {
    const randomIndex = Math.floor(Math.random() * footballers.length);
    return footballers[randomIndex];
}

function showResult(player, isSpecial = false) {
    const resultDiv = document.getElementById('result');
    const playerImage = document.getElementById('playerImage');
    const playerName = document.getElementById('playerName');

    playerImage.src = player.image;
    playerImage.alt = player.name;
    playerName.textContent = player.name;

    if (isSpecial) {
        resultDiv.classList.add('special-result');
    } else {
        resultDiv.classList.remove('special-result');
    }

    resultDiv.style.display = 'block';

    // Scroll to result
    resultDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function handleSubmit() {
    const nameInput = document.getElementById('nameInput');
    const errorMsg = document.getElementById('errorMsg');
    const inputValue = nameInput.value.trim();

    // Validate input
    if (!inputValue) {
        errorMsg.style.display = 'block';
        return;
    }

    errorMsg.style.display = 'none';

    // Check if it's the special name
    if (isSpecialName(inputValue)) {
        showResult(specialPlayer, true);
    } else {
        const player = getRandomPlayer();
        showResult(player, false);
    }
}

function resetForm() {
    const nameInput = document.getElementById('nameInput');
    const resultDiv = document.getElementById('result');

    nameInput.value = '';
    resultDiv.style.display = 'none';
    resultDiv.classList.remove('special-result');
    nameInput.focus();
}

// Event listeners
document.addEventListener('DOMContentLoaded', function() {
    const submitBtn = document.getElementById('submitBtn');
    const tryAgainBtn = document.getElementById('tryAgain');
    const nameInput = document.getElementById('nameInput');

    submitBtn.addEventListener('click', handleSubmit);
    tryAgainBtn.addEventListener('click', resetForm);

    // Allow Enter key to submit
    nameInput.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            handleSubmit();
        }
    });

    // Hide error message when typing
    nameInput.addEventListener('input', function() {
        document.getElementById('errorMsg').style.display = 'none';
    });
});

// Handle image loading errors - use placeholder with player name
document.addEventListener('DOMContentLoaded', function() {
    const playerImage = document.getElementById('playerImage');
    playerImage.addEventListener('error', function() {
        const playerName = document.getElementById('playerName').textContent;
        // Create a placeholder with the player's name
        this.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(playerName)}&size=250&background=1a472a&color=fff&font-size=0.33`;
    });
});
