#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;
typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { Node * value; AppError error; }; } Result_Node___AppError;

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

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_Node___AppError_free(Result_Node___AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    (void)printf("before_a=%u\n", (unsigned)tsc_debug_live_arcs());
    Result_Node___AppError _res_0 = make_i32(7);
    if (!_res_0.ok) {
        AppError e = _res_0.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_Node___AppError_free(&_res_0);
    if (_res_0.ok) { tsc_arc_release(_res_0.value); }
    Result_Node___AppError _res_1 = make_i32(-1);
    if (!_res_1.ok) {
        AppError e = _res_1.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_Node___AppError_free(&_res_1);
    if (_res_1.ok) { tsc_arc_release(_res_1.value); }
    (void)printf("after_a=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
