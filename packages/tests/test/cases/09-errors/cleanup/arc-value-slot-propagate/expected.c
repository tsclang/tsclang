#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;
typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { Node * value; AppError error; }; } Result_Node___AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_Node___AppError make_i32(int32_t tag) {
    if (tag < 0) {
        return (Result_Node___AppError){.ok = false, .error = AppError_new(STR_LIT("negative"))};
    }
    Node *n = tsc_arc_alloc(sizeof(Node));
    n->value = tag;
    return (Result_Node___AppError){.ok = true, .value = n};
}

Result_void_AppError use_i32(int32_t tag) {
    Result_Node___AppError _res_0 = make_i32(tag);
    if (!_res_0.ok) { return (Result_void_AppError){.ok = false, .error = _res_0.error}; }
    Node * a = _res_0.value;
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
    tsc_arc_release(a);
    return (Result_void_AppError){.ok = true};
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

int main(void) {
    TSC_INIT();
    (void)printf("before_a=%u\n", (unsigned)tsc_debug_live_arcs());
    (void)printf("before_s=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_1 = use_i32((i == 1) ? -1 : 5);
        if (!_res_1.ok) {
            AppError e = _res_1.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_void_AppError_free(&_res_1);
    }
    (void)printf("after_a=%u\n", (unsigned)tsc_debug_live_arcs());
    (void)printf("after_s=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
