pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

fn user_agent_value() -> String {
    format!("KuroCat/{} ({})", CURRENT_VERSION, std::env::consts::OS)
}

pub fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let main = clean.split('-').next().unwrap_or(clean);
    let mut parts = main.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

#[cfg(any(windows, test))]
fn parse_http_url(url: &str) -> Result<(bool, String, u16, String), String> {
    let (is_https, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(format!("不支持的地址协议: {}", url));
    };

    let (authority, path_and_query) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    if authority.is_empty() {
        return Err("地址缺少主机名".to_string());
    }

    let default_port = if is_https { 443 } else { 80 };
    let (host, port) = if let Some(colon) = authority.rfind(':') {
        let port_str = &authority[colon + 1..];
        if let Ok(p) = port_str.parse::<u16>() {
            (&authority[..colon], p)
        } else {
            (authority, default_port)
        }
    } else {
        (authority, default_port)
    };

    Ok((
        is_https,
        host.to_string(),
        port,
        path_and_query.to_string(),
    ))
}

/// Compact pure-Rust FIPS 180-4 SHA-256 hasher (zero external crate overhead, zero PowerShell).
struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

impl Sha256 {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            Self::compress(&mut self.state, &block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finish_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            self.buf[self.buf_len..64].fill(0);
            let block = self.buf;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
        }
        self.buf[self.buf_len..56].fill(0);
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.state, &block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{:08x}", word);
        }
        out
    }
}

pub(crate) fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hasher.finish_hex()
}

#[cfg(windows)]
mod winhttp_client {
    use super::parse_http_url;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpGetIEProxyConfigForCurrentUser, WinHttpOpen,
        WinHttpOpenRequest, WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData,
        WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_FLAG_SECURE,
        WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2, WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3,
        WINHTTP_OPTION_SECURE_PROTOCOLS, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalFree(hmem: *mut c_void) -> *mut c_void;
    }

    #[derive(Debug, Clone, Copy)]
    pub struct Timeouts {
        pub resolve_ms: i32,
        pub connect_ms: i32,
        pub send_ms: i32,
        pub receive_ms: i32,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum ProxyMode {
        System,
        Direct,
    }

    struct Handle(*mut c_void);

    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn has_configured_system_proxy() -> bool {
        let mut cfg: WINHTTP_CURRENT_USER_IE_PROXY_CONFIG = unsafe { std::mem::zeroed() };
        if unsafe { WinHttpGetIEProxyConfigForCurrentUser(&mut cfg) } == 0 {
            return false;
        }
        let has_proxy = !cfg.lpszProxy.is_null() || !cfg.lpszAutoConfigUrl.is_null();
        unsafe {
            if !cfg.lpszAutoConfigUrl.is_null() {
                let _ = GlobalFree(cfg.lpszAutoConfigUrl as *mut c_void);
            }
            if !cfg.lpszProxy.is_null() {
                let _ = GlobalFree(cfg.lpszProxy as *mut c_void);
            }
            if !cfg.lpszProxyBypass.is_null() {
                let _ = GlobalFree(cfg.lpszProxyBypass as *mut c_void);
            }
        }
        has_proxy
    }

    fn is_proxy_subsystem_error(code: u32) -> bool {
        matches!(code, 12015 | 12166 | 12167 | 12178 | 12180)
    }

    fn open_session(ua_w: &[u16], proxy_mode: ProxyMode) -> *mut c_void {
        unsafe {
            match proxy_mode {
                ProxyMode::Direct => {
                    WinHttpOpen(ua_w.as_ptr(), WINHTTP_ACCESS_TYPE_NO_PROXY, null(), null(), 0)
                }
                ProxyMode::System => {
                    // Win8.1/10/11: AUTOMATIC_PROXY reads user IE/system proxy & PAC automatically.
                    // Win7 SP1 fallback: DEFAULT_PROXY.
                    let h = WinHttpOpen(
                        ua_w.as_ptr(),
                        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                        null(),
                        null(),
                        0,
                    );
                    if !h.is_null() {
                        h
                    } else {
                        WinHttpOpen(
                            ua_w.as_ptr(),
                            WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                            null(),
                            null(),
                            0,
                        )
                    }
                }
            }
        }
    }

    enum AttemptError {
        PreResponse { code: u32, message: String },
        Fatal(String),
    }

    fn get_stream_once(
        url: &str,
        user_agent: &str,
        extra_headers: Option<&str>,
        timeouts: Timeouts,
        proxy_mode: ProxyMode,
        on_chunk: &mut impl FnMut(&[u8]) -> Result<(), String>,
    ) -> Result<(), AttemptError> {
        let (is_https, host, port, path) = parse_http_url(url).map_err(AttemptError::Fatal)?;
        let ua_w = to_wide(user_agent);

        let session_raw = open_session(&ua_w, proxy_mode);
        if session_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("初始化 WinHTTP 会话失败 (错误码 {})", err),
            });
        }
        let session = Handle(session_raw);

        unsafe {
            let _ = WinHttpSetTimeouts(
                session.0,
                timeouts.resolve_ms,
                timeouts.connect_ms,
                timeouts.send_ms,
                timeouts.receive_ms,
            );
            let mut protocols =
                WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
            if WinHttpSetOption(
                session.0,
                WINHTTP_OPTION_SECURE_PROTOCOLS,
                &protocols as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            ) == 0
            {
                protocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
                let _ = WinHttpSetOption(
                    session.0,
                    WINHTTP_OPTION_SECURE_PROTOCOLS,
                    &protocols as *const u32 as *const c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }

        let host_w = to_wide(&host);
        let connect_raw = unsafe { WinHttpConnect(session.0, host_w.as_ptr(), port, 0) };
        if connect_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("连接 {} 失败 (错误码 {})", host, err),
            });
        }
        let connect = Handle(connect_raw);

        let verb_w = to_wide("GET");
        let path_w = to_wide(&path);
        let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
        let req_raw = unsafe {
            WinHttpOpenRequest(
                connect.0,
                verb_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null(),
                flags,
            )
        };
        if req_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("创建更新请求失败 (错误码 {})", err),
            });
        }
        let request = Handle(req_raw);

        let headers_w = extra_headers.map(to_wide);
        let (hdr_ptr, hdr_len) = match &headers_w {
            Some(buf) => (buf.as_ptr(), (buf.len().saturating_sub(1)) as u32),
            None => (null(), 0),
        };

        let sent = unsafe {
            WinHttpSendRequest(request.0, hdr_ptr, hdr_len, null(), 0, 0, 0)
        };
        if sent == 0 {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("连接 {} 超时或失败 (错误码 {})", host, err),
            });
        }

        let received = unsafe { WinHttpReceiveResponse(request.0, null_mut()) };
        if received == 0 {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("等待 {} 响应失败 (错误码 {})", host, err),
            });
        }

        let mut status_code: u32 = 0;
        let mut status_size = std::mem::size_of::<u32>() as u32;
        let got_status = unsafe {
            WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                &mut status_code as *mut u32 as *mut c_void,
                &mut status_size,
                null_mut(),
            )
        };
        if got_status == 0 {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::Fatal(format!(
                "读取 {} HTTP 状态码失败 (错误码 {})",
                host, err
            )));
        }
        if !(200..=299).contains(&status_code) {
            return Err(AttemptError::Fatal(format!(
                "{} 返回 HTTP {}",
                host, status_code
            )));
        }

        let mut buf = vec![0u8; 32 * 1024];
        loop {
            let mut available: u32 = 0;
            if unsafe { WinHttpQueryDataAvailable(request.0, &mut available) } == 0 {
                let err = unsafe { GetLastError() };
                return Err(AttemptError::Fatal(format!(
                    "读取网络数据流失败 (错误码 {})",
                    err
                )));
            }
            if available == 0 {
                break;
            }
            let mut remaining = available as usize;
            while remaining > 0 {
                let to_read = remaining.min(buf.len()) as u32;
                let mut bytes_read: u32 = 0;
                if unsafe {
                    WinHttpReadData(
                        request.0,
                        buf.as_mut_ptr() as *mut c_void,
                        to_read,
                        &mut bytes_read,
                    )
                } == 0
                {
                    let err = unsafe { GetLastError() };
                    return Err(AttemptError::Fatal(format!(
                        "读取响应内容失败 (错误码 {})",
                        err
                    )));
                }
                if bytes_read == 0 {
                    break;
                }
                on_chunk(&buf[..bytes_read as usize]).map_err(AttemptError::Fatal)?;
                remaining = remaining.saturating_sub(bytes_read as usize);
            }
        }

        Ok(())
    }

    /// Performs a native WinHTTP GET request (no PowerShell / curl child process),
    /// streaming response chunks into `on_chunk`. Supports Win7 SP1 through Win11,
    /// honors system / PAC proxies automatically, and self-heals stale/dead local
    /// proxies by retrying direct (`NO_PROXY`) before failing over.
    pub fn get_stream(
        url: &str,
        user_agent: &str,
        extra_headers: Option<&str>,
        timeouts: Timeouts,
        mut on_chunk: impl FnMut(&[u8]) -> Result<(), String>,
    ) -> Result<(), String> {
        match get_stream_once(url, user_agent, extra_headers, timeouts, ProxyMode::System, &mut on_chunk) {
            Ok(()) => Ok(()),
            Err(AttemptError::Fatal(msg)) => Err(msg),
            Err(AttemptError::PreResponse { code, message }) => {
                if has_configured_system_proxy() || is_proxy_subsystem_error(code) {
                    let direct_timeouts = Timeouts {
                        resolve_ms: timeouts.resolve_ms.min(2_500),
                        connect_ms: timeouts.connect_ms.min(2_500),
                        send_ms: timeouts.send_ms.min(5_000),
                        receive_ms: timeouts.receive_ms,
                    };
                    match get_stream_once(
                        url,
                        user_agent,
                        extra_headers,
                        direct_timeouts,
                        ProxyMode::Direct,
                        &mut on_chunk,
                    ) {
                        Ok(()) => Ok(()),
                        Err(AttemptError::PreResponse { message: m2, .. }) => Err(m2),
                        Err(AttemptError::Fatal(m2)) => Err(m2),
                    }
                } else {
                    Err(message)
                }
            }
        }
    }

    #[cfg_attr(test, allow(dead_code))]
    fn post_json_once(
        url: &str,
        user_agent: &str,
        json_body: &[u8],
        timeouts: Timeouts,
        proxy_mode: ProxyMode,
    ) -> Result<(), AttemptError> {
        let (is_https, host, port, path) = parse_http_url(url).map_err(AttemptError::Fatal)?;
        let ua_w = to_wide(user_agent);
        let session_raw = open_session(&ua_w, proxy_mode);
        if session_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("WinHTTP session error {}", err),
            });
        }
        let session = Handle(session_raw);
        unsafe {
            let _ = WinHttpSetTimeouts(
                session.0,
                timeouts.resolve_ms,
                timeouts.connect_ms,
                timeouts.send_ms,
                timeouts.receive_ms,
            );
            let mut protocols =
                WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
            if WinHttpSetOption(
                session.0,
                WINHTTP_OPTION_SECURE_PROTOCOLS,
                &protocols as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            ) == 0
            {
                protocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
                let _ = WinHttpSetOption(
                    session.0,
                    WINHTTP_OPTION_SECURE_PROTOCOLS,
                    &protocols as *const u32 as *const c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }
        let host_w = to_wide(&host);
        let connect_raw = unsafe { WinHttpConnect(session.0, host_w.as_ptr(), port, 0) };
        if connect_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("WinHTTP connect error {}", err),
            });
        }
        let connect = Handle(connect_raw);
        let verb_w = to_wide("POST");
        let path_w = to_wide(&path);
        let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
        let req_raw = unsafe {
            WinHttpOpenRequest(
                connect.0,
                verb_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null(),
                flags,
            )
        };
        if req_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("WinHTTP request error {}", err),
            });
        }
        let request = Handle(req_raw);
        let headers_w = to_wide("Content-Type: application/json\r\nAccept: application/json\r\n");
        let body_len = json_body.len() as u32;
        let sent = unsafe {
            WinHttpSendRequest(
                request.0,
                headers_w.as_ptr(),
                (headers_w.len().saturating_sub(1)) as u32,
                json_body.as_ptr() as *const c_void,
                body_len,
                body_len,
                0,
            )
        };
        if sent == 0 {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("WinHTTP send error {}", err),
            });
        }
        if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
            let err = unsafe { GetLastError() };
            return Err(AttemptError::PreResponse {
                code: err,
                message: format!("WinHTTP recv error {}", err),
            });
        }
        Ok(())
    }

    #[cfg_attr(test, allow(dead_code))]
    pub fn post_json(url: &str, user_agent: &str, json_body: &[u8], timeouts: Timeouts) {
        if let Err(AttemptError::PreResponse { code, .. }) =
            post_json_once(url, user_agent, json_body, timeouts, ProxyMode::System)
        {
            if has_configured_system_proxy() || is_proxy_subsystem_error(code) {
                let _ = post_json_once(url, user_agent, json_body, timeouts, ProxyMode::Direct);
            }
        }
    }
}

#[cfg(windows)]
pub(crate) fn fetch_text_from_url(
    url: &str,
    connect_timeout_ms: u32,
    receive_timeout_ms: u32,
) -> Result<String, String> {
    let ua = user_agent_value();
    let mut body = Vec::with_capacity(8192);
    winhttp_client::get_stream(
        url,
        &ua,
        Some("Accept: application/json, text/plain, */*\r\nCache-Control: no-cache\r\n"),
        winhttp_client::Timeouts {
            resolve_ms: connect_timeout_ms as i32,
            connect_ms: connect_timeout_ms as i32,
            send_ms: 5_000,
            receive_ms: receive_timeout_ms as i32,
        },
        |chunk| {
            if body.len() + chunk.len() > 2 * 1024 * 1024 {
                return Err("下载内容超过 2 MB 安全上限".to_string());
            }
            body.extend_from_slice(chunk);
            Ok(())
        },
    )?;
    String::from_utf8(body).map_err(|_| "下载内容不是有效的 UTF-8 文本".to_string())
}

#[cfg(windows)]
#[cfg_attr(test, allow(dead_code))]
pub(crate) fn post_json_fire_and_forget(url: &str, json_body: &str) {
    let ua = user_agent_value();
    winhttp_client::post_json(
        url,
        &ua,
        json_body.as_bytes(),
        winhttp_client::Timeouts {
            resolve_ms: 2_500,
            connect_ms: 2_500,
            send_ms: 2_500,
            receive_ms: 2_500,
        },
    );
}

#[cfg(not(windows))]
pub(crate) fn fetch_text_from_url(
    url: &str,
    connect_timeout_ms: u32,
    receive_timeout_ms: u32,
) -> Result<String, String> {
    use std::process::Command;

    let curl_bin = if cfg!(target_os = "macos") {
        "/usr/bin/curl"
    } else {
        "curl"
    };
    let conn_secs = ((connect_timeout_ms as u64 + 999) / 1000).max(2).to_string();
    let max_secs = (((connect_timeout_ms as u64 + receive_timeout_ms as u64) + 999) / 1000)
        .max(4)
        .to_string();
    let ua_hdr = format!("User-Agent: {}", user_agent_value());
    let output = Command::new(curl_bin)
        .args([
            "-fsSL",
            "--connect-timeout",
            &conn_secs,
            "--max-time",
            &max_secs,
            "-H",
            &ua_hdr,
            "-H",
            "Accept: application/json, text/plain, */*",
            "-H",
            "Cache-Control: no-cache",
            url,
        ])
        .output()
        .map_err(|e| format!("无法调用 curl 下载: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "下载失败，请检查网络或代理".to_string()
        } else {
            format!("下载失败: {}", stderr)
        });
    }
    if output.stdout.len() > 2 * 1024 * 1024 {
        return Err("下载内容超过 2 MB 安全上限".to_string());
    }
    String::from_utf8(output.stdout).map_err(|_| "下载内容不是有效的 UTF-8 文本".to_string())
}

#[cfg(not(windows))]
#[cfg_attr(test, allow(dead_code))]
pub(crate) fn post_json_fire_and_forget(url: &str, json_body: &str) {
    use std::process::Command;

    let curl_bin = if cfg!(target_os = "macos") {
        "/usr/bin/curl"
    } else {
        "curl"
    };
    let ua_hdr = format!("User-Agent: {}", user_agent_value());
    let _ = Command::new(curl_bin)
        .args([
            "-fsS",
            "--connect-timeout",
            "2",
            "--max-time",
            "4",
            "-X",
            "POST",
            "-H",
            &ua_hdr,
            "-H",
            "Content-Type: application/json",
            "-H",
            "Accept: application/json",
            "-d",
            json_body,
            url,
        ])
        .output();
}

pub fn open_url_in_browser(url: &str) {
    #[cfg(windows)]
    {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            ShellExecuteW(
                null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            );
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("/usr/bin/open").arg(url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pure_rust_sha256_matches_nist_vectors() {
        let h_empty = Sha256::new();
        assert_eq!(
            h_empty.finish_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h_abc = Sha256::new();
        h_abc.update(b"abc");
        assert_eq!(
            h_abc.finish_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut h_long = Sha256::new();
        h_long.update(b"abcdbcdecdefdefgefghfghighijhijk");
        h_long.update(b"ijkljklmklmnlmnomnopnopq");
        assert_eq!(
            h_long.finish_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn http_url_parser_handles_paths_and_ports() {
        let (https, host, port, path) =
            parse_http_url("https://api.github.com/repos/qianyiai/KuroCat/contents/skills").unwrap();
        assert!(https);
        assert_eq!(host, "api.github.com");
        assert_eq!(port, 443);
        assert_eq!(path, "/repos/qianyiai/KuroCat/contents/skills");

        let (https2, host2, port2, path2) =
            parse_http_url("http://127.0.0.1:8080/dl?v=1").unwrap();
        assert!(!https2);
        assert_eq!(host2, "127.0.0.1");
        assert_eq!(port2, 8080);
        assert_eq!(path2, "/dl?v=1");
    }
}
