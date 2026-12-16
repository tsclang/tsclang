#include "runtime.h"

typedef struct { bool _done; String _result; bool _ok; String _error; } Promise_string;
extern Promise_string httpGet(String url);

typedef struct {
    int32_t _state; String _result; bool _done;
    String url;
    String result;
    Promise_string _await_0;
} fetch_state;

static void fetch_poll(fetch_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->url);
            self->_state = 1;
            /* fall through */
        case 1:
            self->_await_0 = httpGet(self->url);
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
