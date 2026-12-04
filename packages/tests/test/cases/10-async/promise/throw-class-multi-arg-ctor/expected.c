#include "runtime.h"

typedef struct { TscError _base; int32_t code; int32_t port; } NetError;

static NetError NetError_new(int32_t code, int32_t port) {
    NetError self = {0};
    self.code = code;
    self.port = port;
    return self;
}

typedef struct { int32_t _state; int _result; bool _done; } main_state;

typedef struct { bool ok; union { int _dummy; NetError error; }; } Result_void_NetError;
static void NetError_free(NetError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_NetError_free(Result_void_NetError *r) {
    if (!r->ok) {
        NetError_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            ;
            Result_void_NetError _try_err_0 = {0};
            _try_err_0 = (Result_void_NetError){.ok = false, .error = NetError_new(7, 8080)};
            goto _catch_0;
            _catch_0: {
                NetError e = _try_err_0.error;
                tsc_out_i32(e.code);
                tsc_out_ch('\n');
                tsc_out_i32(e.port);
                tsc_out_ch('\n');
                Result_void_NetError_free(&_try_err_0);
            }
            _after_0: ;
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
