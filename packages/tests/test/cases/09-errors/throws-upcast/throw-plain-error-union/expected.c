#include "runtime.h"

typedef struct { TscError _base; } FileError;
static FileError FileError_new(String msg) { FileError s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef enum { _Err_FileError = 0, _Err_TscError = 1 } _ErrTag_FileError_TscError;
typedef struct {
    _ErrTag_FileError_TscError tag;
    union { FileError _0; TscError _1; };
} _ErrUnion_FileError_TscError;

typedef struct {
    bool ok;
    union { String value; _ErrUnion_FileError_TscError error; };
} Result_string_FileError_TscError;

Result_string_FileError_TscError fetch(void) {
    _ErrUnion_FileError_TscError _err = {.tag = _Err_TscError, ._1 = (TscError){ .message = STR_LIT("timeout") }};
    return (Result_string_FileError_TscError){.ok = false, .error = _err};
}

Result_string_FileError_TscError g(void) {
    const TscError e = (TscError){ .message = STR_LIT("boom") };
    _ErrUnion_FileError_TscError _thrown_0 = {.tag = _Err_TscError, ._1 = e};
    return (Result_string_FileError_TscError){.ok = false, .error = _thrown_0};
}

static void FileError_free(FileError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_string_FileError_TscError_free(Result_string_FileError_TscError *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_FileError: FileError_free(&r->error._0); break;
            case _Err_TscError: tsc_string_release(r->error._1.message); break;
            default: break;
        }
    }
}

void _tsc_main(void) {
    Result_string_FileError_TscError _res_1 = fetch();
    if (_res_1.ok) {
        String s = _res_1.value;
        tsc_out_string(s);
        tsc_out_ch('\n');
        tsc_string_release(s);
    } else {
        TscError e = _res_1.error._1;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_string_FileError_TscError_free(&_res_1);
    Result_string_FileError_TscError _res_2 = g();
    if (_res_2.ok) {
        String s = _res_2.value;
        tsc_out_string(s);
        tsc_out_ch('\n');
        tsc_string_release(s);
    } else {
        TscError e = _res_2.error._1;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_string_FileError_TscError_free(&_res_2);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
