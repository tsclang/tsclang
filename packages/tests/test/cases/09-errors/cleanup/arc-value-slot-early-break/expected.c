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
    int32_t sum = 0;
    for (int32_t i = 0; i < 3; i++) {
        Result_Node___AppError _res_0 = make_i32(i);
        if (_res_0.ok) {
            Node * a = _res_0.value;
            if (a->value > 0) {
                Result_Node___AppError_free(&_res_0);
                tsc_arc_release(a);
                break;
            }
            sum = (int32_t)((uint32_t)sum + (uint32_t)a->value);
            tsc_arc_release(a);
        } else {
            AppError e = _res_0.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_Node___AppError_free(&_res_0);
    }
    tsc_out_i32(sum);
    tsc_out_ch('\n');
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
