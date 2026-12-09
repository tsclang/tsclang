#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { AppError *data; size_t length; size_t capacity; } Array_AppError;

#define tsc_array_free_AppError(arr) do { Array_AppError *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) AppError_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_AppError(arr, ...) do { Array_AppError *_a_ = (arr); AppError _v_ = (__VA_ARGS__); tsc_string_retain(_v_._base.message); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (AppError*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(AppError)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail_string(String path) {
    String _arg_0 = tsc_string_concat(STR_LIT("cannot open: "), path);
    AppError _thrown_1 = AppError_new(_arg_0);
    tsc_string_release(_arg_0);
    return (Result_void_AppError){.ok = false, .error = _thrown_1};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

void collect(void) {
    Array_AppError errs = {.data = NULL, .length = 0, .capacity = 0};
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_2 = fail_string(STR_LIT("a.txt"));
        if (!_res_2.ok) {
            AppError e = _res_2.error;
            tsc_array_push_AppError(&errs, e);
        }
        Result_void_AppError_free(&_res_2);
    }
    tsc_out_string(errs.data[0]._base.message);
    tsc_out_ch('\n');
    tsc_array_free_AppError(&errs);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    collect();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
