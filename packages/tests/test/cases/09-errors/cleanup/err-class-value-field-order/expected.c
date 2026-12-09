#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; AppError err; } Node;
typedef struct { bool ok; union { Node * value; AppError error; }; } Result_Node___AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Node_free(Node *self) {
    if (!self) return;
    AppError_free(&self->err);
}

Result_Node___AppError make_i32(int32_t tag) {
    if (tag < 0) {
        return (Result_Node___AppError){.ok = false, .error = AppError_new(STR_LIT("negative"))};
    }
    Node *n = tsc_arc_alloc(sizeof(Node));
    n->value = tag;
    { AppError _tsc_tmp = AppError_new(STR_LIT("boom")); AppError_free(&n->err); n->err = _tsc_tmp; }
    return (Result_Node___AppError){.ok = true, .value = n};
}

static void Result_Node___AppError_free(Result_Node___AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

void _tsc_main(void) {
    Result_Node___AppError _res_0 = make_i32(3);
    if (_res_0.ok) {
        Node * a = _res_0.value;
        tsc_out_i32(a->value);
        tsc_out_ch('\n');
        Node_free(a); tsc_arc_release(a);
    } else {
        AppError e = _res_0.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_Node___AppError_free(&_res_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
