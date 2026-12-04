#include "runtime.h"

typedef struct { TscError _base; } FileError;
typedef struct { TscError _base; } NetError;
typedef enum { _Err_FileError = 0, _Err_NetError = 1 } _ErrTag_FileError_NetError;
typedef struct {
    _ErrTag_FileError_NetError tag;
    union { FileError _0; NetError _1; };
} _ErrUnion_FileError_NetError;

typedef struct {
    bool ok;
    union { int _dummy; _ErrUnion_FileError_NetError error; };
} Result_void_FileError_NetError;

static FileError FileError_new(String msg) {
    FileError self = {0};
    self._base.message = msg;
    return self;
}

static NetError NetError_new(String msg) {
    NetError self = {0};
    self._base.message = msg;
    return self;
}

Result_void_FileError_NetError failF_string(String path) {
    _ErrUnion_FileError_NetError _err = {.tag = _Err_FileError, ._0 = FileError_new(tsc_string_concat(STR_LIT("f: "), path))};
    return (Result_void_FileError_NetError){.ok = false, .error = _err};
}

Result_void_FileError_NetError failN_string(String host) {
    _ErrUnion_FileError_NetError _err = {.tag = _Err_NetError, ._1 = NetError_new(tsc_string_concat(STR_LIT("n: "), host))};
    return (Result_void_FileError_NetError){.ok = false, .error = _err};
}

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

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 2; i++) {
        Result_void_FileError_NetError _res_0 = failF_string(STR_LIT("a.txt"));
        if (!_res_0.ok) {
            TscError e = _res_0.error.tag == _Err_FileError ? _res_0.error._0._base : _res_0.error._1._base;
            tsc_out_string(e.message);
            tsc_out_ch('\n');
        }
        Result_void_FileError_NetError_free(&_res_0);
        Result_void_FileError_NetError _res_1 = failN_string(STR_LIT("h"));
        if (!_res_1.ok) {
            TscError e = _res_1.error.tag == _Err_FileError ? _res_1.error._0._base : _res_1.error._1._base;
            tsc_out_string(e.message);
            tsc_out_ch('\n');
        }
        Result_void_FileError_NetError_free(&_res_1);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
