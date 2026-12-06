#include "runtime.h"

typedef struct { TscError _base; int32_t code; } HttpError;
static HttpError HttpError_new(String msg, int32_t code) { HttpError s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.code = code; return s; }

typedef struct { bool ok; union { int _dummy; HttpError error; }; } Result_void_HttpError;

Result_void_HttpError fail(void) {
    return (Result_void_HttpError){.ok = false, .error = HttpError_new(STR_LIT("not found"), 404)};
}

static void HttpError_free(HttpError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_HttpError_free(Result_void_HttpError *r) {
    if (!r->ok) {
        HttpError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    Result_void_HttpError _res_0 = fail();
    if (!_res_0.ok) {
        HttpError e = _res_0.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
        String _tmp_1 = tsc_i32_to_string(e.code);
        tsc_out_string(_tmp_1);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_1);
    }
    Result_void_HttpError_free(&_res_0);
    return 0;
}
