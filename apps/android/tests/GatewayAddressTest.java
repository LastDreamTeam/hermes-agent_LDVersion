package team.lastdream.hermes;

public final class GatewayAddressTest {
    static void check(String raw, String expected) {
        String result = GatewayAddress.normalize(raw);
        if (expected == null ? result != null : !expected.equals(result))
            throw new AssertionError(raw + " -> " + result);
    }
    public static void main(String[] args) {
        check(" HermEs.Example.org ", "https://hermes.example.org/");
        check("HTTPS://hermes.example.org:443/", "https://hermes.example.org/");
        check("machine.abc.ts.net:8443/agent", "https://machine.abc.ts.net:8443/agent/");
        check("10.0.0.5:9000", "https://10.0.0.5:9000/");
        check("https://[fd00::1]:8080/", "https://[fd00::1]:8080/");
        for (String raw : new String[]{null, "", "foo", "http://a.org", "intent://a.org",
                "file:///tmp", "a.org:", "127.1", "012.0.0.1", "1.2.3.256", "a.org:0",
                "a.org:65536", "a.org:one", "a.org/?token=test", "a.org/#x", "a.org\\@b.org",
                "user:pwd@a.org", "a.org/path/../a", "a.org/..", "a.org//b", "a.org/%2e%2e",
                "a.org/./", "a.org/ foo", "//evil.org", "https:///bad.org", "bad host.com"})
            check(raw, null);
        System.out.println("GatewayAddress OK");
    }
}
