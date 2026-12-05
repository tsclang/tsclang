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
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static NetError NetError_new(String msg) {
    NetError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_FileError_NetError failF_string(String path) {
    String _arg_0 = tsc_string_concat(STR_LIT("f: "), path);
    _ErrUnion_FileError_NetError _thrown_1 = {.tag = _Err_FileError, ._0 = FileError_new(_arg_0)};
    tsc_string_release(_arg_0);
    return (Result_void_FileError_NetError){.ok = false, .error = _thrown_1};
}

Result_void_FileError_NetError failN_string(String host) {
    String _arg_2 = tsc_string_concat(STR_LIT("n: "), host);
    _ErrUnion_FileError_NetError _thrown_3 = {.tag = _Err_NetError, ._1 = NetError_new(_arg_2)};
    tsc_string_release(_arg_2);
    return (Result_void_FileError_NetError){.ok = false, .error = _thrown_3};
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
        Result_void_FileError_NetError _res_4 = failF_string(STR_LIT("a.txt"));
        if (!_res_4.ok) {
            TscError e = _res_4.error.tag == _Err_FileError ? _res_4.error._0._base : _res_4.error._1._base;
            tsc_out_string(e.message);
            tsc_out_ch('\n');
        }
        Result_void_FileError_NetError_free(&_res_4);
        Result_void_FileError_NetError _res_5 = failN_string(STR_LIT("h"));
        if (!_res_5.ok) {
            TscError e = _res_5.error.tag == _Err_FileError ? _res_5.error._0._base : _res_5.error._1._base;
            tsc_out_string(e.message);
            tsc_out_ch('\n');
        }
        Result_void_FileError_NetError_free(&_res_5);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
