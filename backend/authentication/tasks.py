from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from celery import Celery

# app = Celery()
from wazi.celery import app   
channel_layer = get_channel_layer()

@app.task
def unsent_work_sweep():
    """Staff sign-ins that ended or lapsed with unsent work on the device: tell the admins."""
    from authentication.utils.unsent_alerts import sweep

    return sweep()


@app.task
def check_pending_id_photos():
    """ID and passport photos kept while Claude couldn't be reached: compare their numbers now."""
    from authentication.utils.id_documents import check_pending

    return check_pending()


@app.task
def load_agent_users():

    result= async_to_sync(channel_layer.group_send)(
            'agent-users',
            {
                "type": "send_agent_users"
            },
        )
    return result



@app.task
def load_agent_entities():

    result= async_to_sync(channel_layer.group_send)(
            'agent-entities',
            {
                "type": "send_agent_entities"
            },
        )
    return result


@app.task
def load_client_entities():

    result= async_to_sync(channel_layer.group_send)(
            'client-entities',
            {
                "type": "send_client_entities"
            },
        )
    return result