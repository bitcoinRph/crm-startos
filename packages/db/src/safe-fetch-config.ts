export const SAFE_FETCH = {
	retryableTransportErrors: [
		"ECONNREFUSED",
		"ECONNRESET",
		"ECONNABORTED",
		"EHOSTUNREACH",
		"ENETUNREACH",
		"ETIMEDOUT",
		"EPIPE",
		"ConnectionRefused",
		"ConnectionClosed",
		"UND_ERR_CONNECT_TIMEOUT",
		"UND_ERR_SOCKET",
	],
} as const;
