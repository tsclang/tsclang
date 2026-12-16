#include "runtime.h"

typedef struct { bool _done; String _result; bool _ok; String _error; } Promise_string;
extern Promise_string httpPost(String url, String body);

typedef struct {
    int32_t _state; String _result; bool _done;
    String url;
    String result;
    Promise_string _await_0;
} send_state;

static void send_poll(send_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->url);
            self->_state = 1;
            /* fall through */
        case 1:
            self->_await_0 = httpPost(self->url, tsc_string_concat(STR_LIT("ping:"), self->url));
            if (!self->_await_0._done) return;
            self->result = self->_await_0._result;
            self->_result = self->result;
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->url);
            tsc_string_release(self->result);
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
