#include "runtime.h"

typedef struct { TscError _base; } FileError;
typedef struct { TscError _base; } NetError;

static FileError FileError_new(String msg) {
    FileError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static NetError NetError_new(String msg) {
    NetError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

typedef enum { _Err_FileError = 0, _Err_NetError = 1 } _ErrTag_FileError_NetError;
typedef struct {
    _ErrTag_FileError_NetError tag;
    union { FileError _0; NetError _1; };
} _ErrUnion_FileError_NetError;

typedef struct {
    bool ok;
    union { int _dummy; _ErrUnion_FileError_NetError error; };
} Result_void_FileError_NetError;

typedef struct { int32_t _state; Result_void_FileError_NetError _result; bool _done; String p; } failF_state;

static void failF_poll(failF_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->p);
            String _arg_0 = tsc_string_concat(STR_LIT("f: "), self->p);
            self->_result = (Result_void_FileError_NetError){.ok = false, .error = (_ErrUnion_FileError_NetError){.tag = _Err_FileError, ._0 = FileError_new(_arg_0)}};
            tsc_string_release(_arg_0);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->p);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; Result_void_FileError_NetError _result; bool _done; String h; } failN_state;

static void failN_poll(failN_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->h);
            String _arg_1 = tsc_string_concat(STR_LIT("n: "), self->h);
            self->_result = (Result_void_FileError_NetError){.ok = false, .error = (_ErrUnion_FileError_NetError){.tag = _Err_NetError, ._1 = NetError_new(_arg_1)}};
            tsc_string_release(_arg_1);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->h);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; failF_state _await_0; failN_state _await_1; } churn_state;
static void FileError_free(FileError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void NetError_free(NetError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_FileError_NetError_free(Result_void_FileError_NetError *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_FileError: FileError_free(&r->error._0); break;
            case _Err_NetError: NetError_free(&r->error._1); break;
            default: break;
        }
    }
}

static void churn_poll(churn_state *self) {
    switch (self->_state) {
        case 0:
            int32_t i = 0;
            self->_state = 1;
            /* fall through */
case_1:
        case 1:
            if (!(i < 2)) { goto for_1_end; }
            Result_void_FileError_NetError _try_err_2 = {0};
            self->_await_0 = (failF_state){0};
            self->_await_0.p = STR_LIT("a.txt");
            self->_state = 2;
            /* fall through */
        case 2:
            failF_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) { _try_err_2 = (Result_void_FileError_NetError){.ok = false, .error = self->_await_0._result.error}; goto _catch_2; }
            goto _after_2;
            _catch_2: {
                if (_try_err_2.error.tag == _Err_FileError || _try_err_2.error.tag == _Err_NetError) {
                TscError e = _try_err_2.error.tag == _Err_FileError ? _try_err_2.error._0._base : _try_err_2.error._1._base;
                tsc_out_string(e.message);
                tsc_out_ch('\n');
                Result_void_FileError_NetError_free(&_try_err_2);
                }
            }
            _after_2: ;
            Result_void_FileError_NetError _try_err_3 = {0};
            self->_await_1 = (failN_state){0};
            self->_await_1.h = STR_LIT("h");
            self->_state = 3;
            /* fall through */
        case 3:
            failN_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            if (!self->_await_1._result.ok) { _try_err_3 = (Result_void_FileError_NetError){.ok = false, .error = self->_await_1._result.error}; goto _catch_3; }
            goto _after_3;
            _catch_3: {
                if (_try_err_3.error.tag == _Err_FileError || _try_err_3.error.tag == _Err_NetError) {
                TscError e = _try_err_3.error.tag == _Err_FileError ? _try_err_3.error._0._base : _try_err_3.error._1._base;
                tsc_out_string(e.message);
                tsc_out_ch('\n');
                Result_void_FileError_NetError_free(&_try_err_3);
                }
            }
            _after_3: ;
for_1_cont:
            i++;
            if (!(i < 2)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; churn_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
            self->_await_0 = (churn_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            churn_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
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
